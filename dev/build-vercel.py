#!/usr/bin/env python3
"""Gera o pacote estático do painel para a Vercel.
  python3 dev/build-vercel.py saida/                       -> modo demonstração (dados fictícios)
  python3 dev/build-vercel.py saida/ --backend https://api.seudominio.com   -> painel real; /api/* é repassado ao seu servidor
"""
import sys, json, shutil, pathlib, subprocess
root = pathlib.Path(__file__).resolve().parent.parent / 'public'
out = pathlib.Path(sys.argv[1]); backend = None
if '--backend' in sys.argv: backend = sys.argv[sys.argv.index('--backend') + 1].rstrip('/')
shutil.rmtree(out, ignore_errors=True); out.mkdir(parents=True)
for f in ['index.html', 'app.css', 'app.js', 'demo.js']: shutil.copy(root / f, out / f)
if not backend:  # demonstração: embute o .zip do projeto para a página Instalação baixar
    (out / 'dl').mkdir(); subprocess.run(['node', '-e', "import('./lib/setup.js').then(m=>require('fs').writeFileSync(process.argv[1],m.buildZip()))", str(out / 'dl' / 'zapflow.zip')], cwd=root.parent, check=True)
    for src, dst in [('iniciar.bat', 'iniciar.bat'), ('iniciar.sh', 'iniciar.sh'), ('docker-compose.yml', 'docker-compose.yml'), ('.env.example', 'zapflow.env')]: shutil.copy(root.parent / src, out / 'dl' / dst)
html = (out / 'index.html').read_text().replace('<script src="demo.js"></script>', '<script src="config.js"></script>\n<script src="demo.js"></script>')
(out / 'index.html').write_text(html)
(out / 'config.js').write_text('window.__ZF_DEMO=%s;\n' % ('false' if backend else 'true'))
csp = "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
cfg = {'cleanUrls': True, 'headers': [{'source': '/(.*)', 'headers': [
    {'key': 'X-Content-Type-Options', 'value': 'nosniff'}, {'key': 'Referrer-Policy', 'value': 'no-referrer'},
    {'key': 'X-Frame-Options', 'value': 'DENY'}, {'key': 'Content-Security-Policy', 'value': csp}]}]}
if backend: cfg['rewrites'] = [{'source': '/api/:path*', 'destination': backend + '/api/:path*'}]
(out / 'vercel.json').write_text(json.dumps(cfg, indent=2) + '\n')
print('pacote em', out, '| modo:', 'backend ' + backend if backend else 'demonstração')
