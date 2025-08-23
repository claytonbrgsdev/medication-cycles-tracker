#!/usr/bin/env python3
import http.server
import socketserver
import socket
import webbrowser
import os
import contextlib
import time


def find_free_port(preferred=5173, max_tries=20):
    port = preferred
    for _ in range(max_tries):
        with contextlib.closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                port += 1
    return preferred


def main():
    here = os.path.abspath(os.path.dirname(__file__))
    os.chdir(here)

    port = find_free_port()
    address = ("127.0.0.1", port)

    Handler = http.server.SimpleHTTPRequestHandler
    # Quiet logs a bit
    class QuietHandler(Handler):
        def log_message(self, format, *args):
            print("[server]", format % args)

    with socketserver.ThreadingTCPServer(address, QuietHandler) as httpd:
        httpd.allow_reuse_address = True
        url = f"http://{address[0]}:{address[1]}/index.html"
        print(f"Serving {here}\n→ {url}")
        # Open default browser
        try:
            webbrowser.open(url, new=1, autoraise=True)
        except Exception:
            pass
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down...")
        finally:
            httpd.server_close()


if __name__ == "__main__":
    main()


