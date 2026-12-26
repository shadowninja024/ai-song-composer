import numpy as np, subprocess, os, json, math, wave, struct
SR=44100
def load_wav(path):
    raw=subprocess.check_output(['ffmpeg','-v','error','-i',path,'-ac','2','-ar',str(SR),'-f','f32le','-'])
    return np.frombuffer(raw,dtype=np.float32).reshape(-1,2).copy()
def save_mp3(audio,path):
    p=subprocess.Popen(['ffmpeg','-y','-v','error','-f','f32le','-ac','2','-ar',str(SR),'-i','-','-codec:a','libmp3lame','-b:a','192k',path],stdin=subprocess.PIPE)
    p.communicate(audio.astype(np.float32).tobytes())
def resample(a,rate):
    n=int(len(a)/rate); idx=np.linspace(0,len(a)-1,n)
    return np.stack([np.interp(idx,np.arange(len(a)),a[:,c]) for c in range(a.shape[1])],axis=1).astype(np.float32)
def analyse(a):
    mono=a.mean(1); hop=1024; frames=len(mono)//hop
    env=np.array([np.sqrt(np.mean(mono[i*hop:(i+1)*hop]**2)) for i in range(frames)],dtype=np.float64)
    onset=np.maximum(0,np.diff(env,prepend=0)); fps=SR/hop; best=(0,120)
    for bpm in range(70,181):
        lag=int(fps*60/bpm); s=np.dot(onset[lag:],onset[:-lag])/max(1,frames)
        if s>best[0]:best=(s,bpm)
    # key via FFT pitch-class energy
    spec=np.abs(np.fft.rfft(mono[:SR*30]*np.hanning(min(len(mono),SR*30))))
    freqs=np.fft.rfftfreq(min(len(mono),SR*30),1/SR); hist=np.zeros(12)
    m=(freqs>60)&(freqs<2000)
    midi=np.round(69+12*np.log2(freqs[m]/440)).astype(int)%12
    np.add.at(hist,midi,spec[m])
    pc=int(np.argmax(hist)); names=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"]
    root=55*2**((pc-9)/12)
    while root<41:root*=2
    while root>82:root/=2
    return {"bpm":best[1],"key":names[pc]+" minor (est.)","root":float(root),"rms":float(np.sqrt(np.mean(a**2)))}
def best_segment(a,seg=9.6):
    mono=np.abs(a.mean(1)); win=int(seg*SR); best=( -1,0)
    for t in range(int(len(a)*.08),max(int(len(a)*.08)+1,len(a)-win),SR):
        s=float(np.mean(mono[t:t+win]**2))
        if s>best[0]:best=(s,t)
    return a[best[1]:best[1]+win]
def trigger(out,sample,t,gain=1.0,rate=1.0):
    s=resample(sample,rate) if rate!=1 else sample
    i=int(t*SR); n=min(len(s),len(out)-i)
    if n>0 and i>=0: out[i:i+n]+=s[:n]*gain
def synth(kind,freq=55,dur=.3):
    t=np.arange(int(dur*SR))/SR
    if kind=='kick': x=np.sin(2*np.pi*(150*np.exp(-t*18)+44)*t)*np.exp(-t*14)
    elif kind=='snare': x=np.random.randn(len(t))*np.exp(-t*22)
    elif kind=='hat': x=np.random.randn(len(t))*np.exp(-t*70)
    elif kind=='bell': x=(np.sin(2*np.pi*freq*8*t)+.6*np.sin(2*np.pi*freq*11.8*t))*np.exp(-t*9)
    elif kind=='808':
        f=np.where(t<dur*.55,freq,freq*1.189); ph=np.cumsum(f)/SR; x=np.tanh(2.2*np.sin(2*np.pi*ph))*np.exp(-t*3.2)
    else: x=np.zeros(len(t))
    return np.stack([x,x],axis=1).astype(np.float32)
GENRES={
 'montagem':dict(bpm=118,rate=.80,kick=[0,6,10],snare=[4,12],hat=list(range(0,16,2)),bell=[0,3,6,8,11,14],bass=[0,6,10]),
 'ultraslowed':dict(bpm=105,rate=.68,kick=[0,10],snare=[8],hat=[0,4,8,12,14],bell=[0,6,8,14],bass=[0,10]),
 'phonk':dict(bpm=140,rate=.86,kick=[0,7,10],snare=[4,12],hat=[2,6,10,14],bell=[0,3,6,10,12],bass=[0,7,10]),
 'drift':dict(bpm=145,rate=.90,kick=[0,6,10],snare=[4,12],hat=list(range(0,16,2)),bell=[0,6,8,14],bass=[0,6,10]),
}
def render(src_path,out_path,genre='montagem',seconds=120,intensity=.9,samples=None,progress=lambda p,m:None):
    progress(10,'Loading audio'); a=load_wav(src_path)
    progress(20,'Analysing tempo, key, loudness'); info=analyse(a); G=GENRES.get(genre,GENRES['montagem'])
    seg=best_segment(a); seg=resample(seg,G['rate'])
    # band-filter source chop (simple one-pole lowpass + level)
    alpha=.18; filt=np.zeros_like(seg); y=np.zeros(2)
    for i in range(len(seg)):
        y+=alpha*(seg[i]-y); filt[i]=y
    seg=filt
    rms=np.sqrt(np.mean(seg**2))+1e-9; seg*=min(1.2,.16/rms)*.55
    bpm=G['bpm']; beat=60/bpm; step=beat/4; bars=int(seconds/(beat*4))
    out=np.zeros((int(seconds*SR),2),dtype=np.float32)
    S=samples or {}
    def get(name,kind,freq=55,dur=.3):
        return S.get(name) if name in S else synth(kind,freq,dur)
    kick=get('kick','kick'); snare=get('snare','snare'); hat=get('hat','hat',dur=.06)
    bell_notes=[1,1,1.189,1,1.498,1.189,1,.891]; prog=[1,1,.891,1.189]
    for bar in range(bars):
        progress(25+int(65*bar/max(1,bars)),f'Arranging bar {bar+1}/{bars}')
        f=bar/max(1,bars); sec='intro' if f<.08 else 'build' if f<.22 else 'drop' if f<.55 else 'break' if f<.68 else 'drop2' if f<.92 else 'outro'
        vol={'intro':.35,'build':.65,'drop':1,'break':.4,'drop2':1,'outro':.35}[sec]*intensity
        bt=bar*beat*4; root=info['root']*prog[bar%4]
        if sec not in ('intro',):
            # loop chop enters after intro, ducked under engine
            pos=int(bt*SR); n=min(len(seg),len(out)-pos)
            # tile segment within bar
            filled=0
            while filled<n:
                m=min(len(seg),n-filled); out[pos+filled:pos+filled+m]+=seg[:m]*(0.5 if sec in('drop','drop2') else .8); filled+=m
        for s in G['kick']:
            if sec!='intro' or s==0: trigger(out,kick,bt+s*step,1.15*vol)
        if sec!='intro':
            for s in G['snare']: trigger(out,snare,bt+s*step,.6*vol)
        for s in G['hat']: trigger(out,hat,bt+s*step,.16*vol)
        if sec in('drop','drop2','build'):
            for s in G['bass']:
                b=S.get('808') if '808' in S else synth('808',root,step*3.4)
                trigger(out,b,bt+s*step,.9*vol,rate=(root/43.65) if '808' in S else 1)
        if sec in('drop','drop2'):
            for idx,s in enumerate(G['bell']):
                freq=info['root']*8*bell_notes[(bar+idx)%8]
                b=S.get('cowbell') if 'cowbell' in S else synth('bell',info['root']*bell_notes[(bar+idx)%8],.35)
                trigger(out,b,bt+s*step,.5*vol,rate=(freq/349.23) if 'cowbell' in S else 1)
    progress(93,'Mastering'); out=np.tanh(out*1.15)*.92
    fade=int(2*SR); out[-fade:]*=np.linspace(1,0,fade)[:,None]
    save_mp3(out,out_path); progress(100,'Done')
    return {**info,'bpm_used':bpm,'genre':genre,'seconds':seconds}
