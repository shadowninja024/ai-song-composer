import os,json,threading,uuid,time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from remix_engine import render,load_wav
TOKEN=os.environ.get('REMIX_TOKEN',''); PORT=int(os.environ.get('REMIX_PORT','8791'))
SAMPLE_DIR=os.environ.get('REMIX_SAMPLES','samples'); jobs={}
def load_samples():
    out={}
    if os.path.isdir(SAMPLE_DIR):
        for name in os.listdir(SAMPLE_DIR):
            if name.lower().endswith(('.wav','.mp3')):
                key=name.rsplit('.',1)[0].lower()
                try:out[key]=load_wav(os.path.join(SAMPLE_DIR,name))
                except Exception:pass
    return out
SAMPLES=load_samples()
class H(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def send_json(self,obj,code=200):
        b=json.dumps(obj).encode();self.send_response(code);self.send_header('Content-Type','application/json');self.send_header('Access-Control-Allow-Origin','*');self.end_headers();self.wfile.write(b)
    def do_OPTIONS(self):
        self.send_response(204);self.send_header('Access-Control-Allow-Origin','*');self.send_header('Access-Control-Allow-Headers','Content-Type,X-Remix-Token');self.send_header('Access-Control-Allow-Methods','GET,POST,OPTIONS');self.end_headers()
    def auth(self):return not TOKEN or self.headers.get('X-Remix-Token')==TOKEN
    def do_GET(self):
        if self.path=='/health':return self.send_json({'ok':True,'samples':sorted(SAMPLES),'version':'3.0'})
        if self.path.startswith('/job/'):
            j=jobs.get(self.path[5:]);return self.send_json(j or {'error':'unknown job'},200 if j else 404)
        if self.path.startswith('/result/'):
            j=jobs.get(self.path[8:])
            if not j or j.get('status')!='done':return self.send_json({'error':'not ready'},404)
            data=open(j['file'],'rb').read();self.send_response(200);self.send_header('Content-Type','audio/mpeg');self.send_header('Access-Control-Allow-Origin','*');self.end_headers();self.wfile.write(data);return
        self.send_json({'error':'not found'},404)
    def do_POST(self):
        if not self.auth():return self.send_json({'error':'bad token'},401)
        if self.path!='/remix':return self.send_json({'error':'not found'},404)
        length=int(self.headers.get('Content-Length','0'))
        if length>60*1024*1024:return self.send_json({'error':'file too large'},413)
        data=self.rfile.read(length); jid=uuid.uuid4().hex[:12]
        src=f'/tmp/remix-{jid}.audio'; out=f'/tmp/remix-{jid}.mp3';open(src,'wb').write(data)
        genre=self.headers.get('X-Genre','montagem'); seconds=int(self.headers.get('X-Seconds','120'))
        jobs[jid]={'status':'running','progress':0,'message':'Queued'}
        def work():
            try:
                info=render(src,out,genre,seconds,.9,SAMPLES,lambda p,m:jobs[jid].update(progress=p,message=m))
                jobs[jid].update(status='done',progress=100,message='Done',file=out,info=info)
            except Exception as e:jobs[jid].update(status='error',message=str(e))
        threading.Thread(target=work,daemon=True).start()
        self.send_json({'job_id':jid})
if __name__=='__main__':
    print('Remix backend v3.0 on',PORT,'samples',sorted(SAMPLES),flush=True)
    ThreadingHTTPServer(('127.0.0.1',PORT),H).serve_forever()
