# Azure Requiem 本機伺服器（第 45.68 版）
#   和 python -m http.server 8000 一樣提供遊戲檔案；另外多一個 /__hw：
#   用 nvidia-smi 讀 NVIDIA 顯示卡的溫度、使用率、時脈、功耗，給設定頁的效能測試畫圖表（瀏覽器本身讀不到這些）。
#   沒有 NVIDIA 顯示卡或沒有 nvidia-smi 時 /__hw 回 {"ok": false}，遊戲照常運作。只讀取，不改任何東西。
import http.server, json, subprocess, threading, time, sys

PORT = 8000
_cache = {"t": 0.0, "v": None}
_lock = threading.Lock()
FIELDS = "name,temperature.gpu,utilization.gpu,clocks.gr,power.draw"

def read_hw():
    with _lock:
        now = time.time()
        if _cache["v"] is not None and now - _cache["t"] < 0.9:
            return _cache["v"]
        try:
            out = subprocess.run(["nvidia-smi", "--query-gpu=" + FIELDS, "--format=csv,noheader,nounits"],
                                 capture_output=True, text=True, timeout=3, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            line = out.stdout.strip().splitlines()[0]
            p = [x.strip() for x in line.split(",")]
            def num(s):
                try: return float(s)
                except ValueError: return None
            v = {"ok": True, "name": p[0], "temp": num(p[1]), "util": num(p[2]), "clock": num(p[3]), "power": num(p[4])}
        except Exception as e:
            v = {"ok": False, "err": type(e).__name__}
        _cache["t"], _cache["v"] = now, v
        return v

class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] == "/__hw":
            body = json.dumps(read_hw()).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()
    def log_message(self, fmt, *args):
        if "/__hw" not in (args[0] if args else ""):
            super().log_message(fmt, *args)

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else PORT
    with http.server.ThreadingHTTPServer(("", port), Handler) as srv:
        print(f"Azure Requiem local server: http://localhost:{port}  (GPU readings: /__hw)")
        srv.serve_forever()
