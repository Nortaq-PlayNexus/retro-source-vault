#!/usr/bin/env python3
"""Local static server for Retro Source Vault, a drop-in replacement for `python -m http.server`.
It also sends the cross-origin isolation headers (COOP/COEP). Those give the page SharedArrayBuffer,
which the threaded EmulatorJS cores need (PSP via PPSSPP, DOS via DOSBox Pure).
Everything else works with plain `python -m http.server 8000` as well.
Usage:  python3 tools/serve.py [port]      (run from the retro-source-vault folder or anywhere)"""
import http.server, os, sys, functools

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.wasm': 'application/wasm', '.js': 'text/javascript', '.mjs': 'text/javascript',
                      '.md': 'text/markdown; charset=utf-8', '.wad': 'application/octet-stream'}
    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        super().end_headers()

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    srv = http.server.ThreadingHTTPServer(('0.0.0.0', port), functools.partial(Handler, directory=root))
    print(f'Retro Source Vault on http://localhost:{port}/  (cross-origin isolated: threaded cores enabled)')
    try: srv.serve_forever()
    except KeyboardInterrupt: pass
