#!/usr/bin/env python3
"""带 SPA fallback 的静态服务，用于本地验证（对齐 Cloudflare Pages 行为）。

用法: python3 spa-server.py <dir> <port>
所有找不到的路径回 index.html（HTTP 200），与 Pages 一致。
"""
import http.server
import os
import socketserver
import sys

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "dist")
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8898
INDEX = os.path.join(ROOT, "index.html")


class SPAHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def send_head(self):
        path = self.translate_path(self.path)
        if not os.path.isfile(path):
            # 目录里没 index.html，或路径本身不存在 → 交给 SPA
            self.path = "/index.html"
        return super().send_head()

    def log_message(self, format, *args):  # noqa: A002 - 必须与基类同名
        pass


socketserver.TCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(("127.0.0.1", PORT), SPAHandler) as httpd:
    print(f"SPA server on http://127.0.0.1:{PORT}  root={ROOT}", flush=True)
    httpd.serve_forever()
