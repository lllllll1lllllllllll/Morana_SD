#!/usr/bin/env python3
"""Process memory scanning engine for Linux (/proc/<pid>/mem).
Uses only the Python standard library and requires root privileges."""
import atexit
import base64
import bisect
import contextlib
import glob
import os
import re
import signal
import struct
import sys
import threading
import time
from array import array

TYPES = {
    "int8": ("<b", 1),
    "int16": ("<h", 2),
    "int32": ("<i", 4),
    "int64": ("<q", 8),
    "float32": ("<f", 4),
    "float64": ("<d", 8),
}
DEFAULT_TYPES = ["int16", "int32", "int64", "float32", "float64"]

MAX_RESULTS = 3_000_000      # Maximum results per type
MEM_LIMIT = 512 << 20        # Total memory limit for all search results
MEM_MIN = 1 << 20            # Minimum free memory required to start a search
MAX_REGION = 8 << 30         # Skip memory regions larger than 8 GiB
CHUNK = 4 << 20              # Block size for the initial scan
WINDOW = 256 << 10           # Maximum read window for subsequent scans
PAGE = 4096
SLOTS = 6

SKIP_EXACT = {
    "xalia.exe", "explorer.exe", "services.exe", "winedevice.exe", "plugplay.exe",
    "svchost.exe", "rpcss.exe", "wineboot.exe", "steam.exe", "crashhandler.exe",
    "lsteamclient.exe", "conhost.exe", "start.exe", "reaper", "wineserver", "wine",
    "wine64", "wine-preloader", "wine64-preloader", "steam", "steamwebhelper",
    "steam-launch-wrapper", "gameoverlayui", "bwrap", "proton",
}
SKIP_PREFIX = ("pressure-vessel", "srt-", "pv-", "python")


class Cancelled(Exception):
    pass


class EngineError(Exception):
    """An error identified by a code; the UI supplies the localized message."""

    def __init__(self, code, **params):
        super().__init__(code)
        self.code = code
        self.params = params


def exclusive(fn):
    """Allow only one expensive operation at a time; Engine.cancel() can interrupt it."""
    def wrapper(self, *a, **kw):
        if not self._op.acquire(blocking=False):
            raise EngineError("busy")
        self._cancel.clear()
        try:
            return fn(self, *a, **kw)
        finally:
            self._op.release()
    wrapper.__name__ = fn.__name__
    return wrapper


# --------------------------------------------------------------- value conversion

def encode(tname, text):
    """Convert text to bytes of the requested type, or return None if it is invalid."""
    fmt, _ = TYPES[tname]
    text = str(text).strip().replace(",", ".")
    try:
        if tname.startswith("float"):
            return struct.pack(fmt, float(text))
        try:
            n = int(text, 10)
        except ValueError:
            n = int(text, 0)
        return struct.pack(fmt, n)
    except (ValueError, struct.error, OverflowError):
        return None


def decode(tname, raw):
    return struct.unpack(TYPES[tname][0], raw)[0]


def fmt_val(tname, value):
    if tname == "float32":
        return "%.7g" % value
    if tname == "float64":
        return "%.12g" % value
    return str(value)


# --------------------------------------------------------------- processes

def _read(path):
    with open(path, "rb") as f:
        return f.read()


def proc_name(pid):
    try:
        raw = _read(f"/proc/{pid}/cmdline")
        first = raw.split(b"\0", 1)[0].decode("utf-8", "replace")
        name = re.split(r"[\\/]", first)[-1]
        if name:
            return name
        return _read(f"/proc/{pid}/comm").decode("utf-8", "replace").strip()
    except OSError:
        return ""


def proc_rss_kb(pid):
    try:
        m = re.search(rb"VmRSS:\s+(\d+)", _read(f"/proc/{pid}/status"))
        return int(m.group(1)) if m else 0
    except OSError:
        return 0


NOISE_EXACT = {
    "exe", "xwayland", "mangoapp", "plugin_loader", "pluginloader", "networkmanager", "bluetoothd",
    "bash", "sh", "zsh", "fish", "sshd", "sudo", "login", "agetty", "sleep", "tail", "cat", "grep",
    "ps", "less", "nano", "vim", "top", "htop", "cron", "crond", "iwd", "udisksd", "upowerd",
    "polkitd", "wpa_supplicant", "(sd-pam)", "rtkit-daemon", "accounts-daemon",
}
NOISE_PREFIX = (
    "gamescope", "kwin", "plasma", "systemd", "steamos", "dbus", "xdg-", "pipewire", "wireplumber",
    "sddm", "avahi", "udisks", "upower", "polkit", "gvfs", "at-spi", "ibus", "fcitx", "kded",
    "kactivity", "ksmserver", "krunner", "baloo", "org.",
)


def is_noise(name):
    """System services and Decky plugin backends (often identifiable by main.py)."""
    low = name.lower().rstrip(")")
    return low in NOISE_EXACT or low.startswith(NOISE_PREFIX) or low.endswith(".py")


def is_helper(name):
    low = name.lower()
    return low in SKIP_EXACT or low.startswith(SKIP_PREFIX)


def _stat_tail(pid):
    """Fields in /proc/<pid>/stat after the process name, which may contain parentheses."""
    try:
        data = _read(f"/proc/{pid}/stat").decode("utf-8", "replace")
        return data[data.rindex(")") + 2:].split()
    except (OSError, ValueError):
        return None


def proc_state(pid):
    tail = _stat_tail(pid)
    return tail[0] if tail else None


def proc_start(pid):
    """Process start time; combined with the PID, it uniquely identifies the process instance."""
    tail = _stat_tail(pid)
    return tail[19] if tail and len(tail) > 19 else None


def proc_appid(pid):
    try:
        env = _read(f"/proc/{pid}/environ").split(b"\0")
    except OSError:
        return None
    app = game = None
    for item in env:
        if item.startswith(b"SteamAppId="):
            app = item[len(b"SteamAppId="):].decode("utf-8", "replace")
        elif item.startswith(b"SteamGameId="):
            game = item[len(b"SteamGameId="):].decode("utf-8", "replace")
    for v in (game, app):
        if v and v != "0":
            return v
    return None


def find_candidates(appid=None):
    """Running game processes (with SteamGameId/SteamAppId), sorted by memory usage, highest first."""
    out = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        pid = int(entry)
        found = proc_appid(pid)
        if found is None:
            continue
        if appid is not None and found != str(appid):
            continue
        name = proc_name(pid)
        if not name or is_helper(name):
            continue
        out.append((pid, proc_rss_kb(pid), name, found))
    out.sort(key=lambda t: -t[1])
    return out


def list_processes():
    """Processes available in the UI: games and other high-memory processes."""
    games = find_candidates()
    taken = {g[0] for g in games}
    return {
        "games": [{"pid": p, "name": n, "appid": a, "mb": r // 1024} for p, r, n, a in games[:8]],
        "others": [{"pid": p, "name": n, "appid": None, "mb": r // 1024}
                   for p, r, n in top_processes(40) if p not in taken][:40],
    }


def top_processes(limit=40, min_mb=20):
    """High-memory processes with system services filtered out (for manual selection, emulators, etc.)."""
    rows = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        pid = int(entry)
        name = proc_name(pid)
        if not name or is_helper(name) or is_noise(name):
            continue
        rss = proc_rss_kb(pid)
        if rss >= min_mb * 1024:
            rows.append((pid, rss, name))
    rows.sort(key=lambda r: -r[1])
    return rows[:limit]


COVER_MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
COVER_MAX = 2_500_000


def find_cover(home, appid):
    """Return a 600x900 Steam cover from the local cache as a data URI, or None.
    No internet connection is needed. Some cached covers may be lower resolution, which is acceptable here.
    Search order:
    1. The user's custom artwork in userdata/.../grid (including artwork for non-Steam shortcuts).
    2. The library cache, supporting flat, appid-based, and nested-hash directory layouts."""
    try:
        gid = int(appid)
    except (TypeError, ValueError):
        return None
    app32 = gid >> 32 if gid > 0xFFFFFFFF else gid
    steam = glob.escape(os.path.join(home, ".local", "share", "Steam"))
    lc = f"{steam}/appcache/librarycache"
    patterns = [
        f"{steam}/userdata/*/config/grid/{app32}p.*",
        f"{lc}/{app32}_library_600x900.*",
        f"{lc}/{app32}/library_600x900.*",
        f"{lc}/{app32}/*/library_600x900.*",
    ]
    for pat in patterns:
        files = [f for f in glob.glob(pat) if os.path.isfile(f) and os.path.splitext(f)[1].lower() in COVER_MIME]
        files.sort(key=os.path.getmtime, reverse=True)
        for f in files:
            try:
                if os.path.getsize(f) > COVER_MAX:
                    continue
                with open(f, "rb") as fh:
                    raw = fh.read()
            except OSError:
                continue
            mime = COVER_MIME[os.path.splitext(f)[1].lower()]
            return f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")
    return None


def read_regions(pid):
    """Return writable process memory regions as (start, end) address pairs."""
    out = []
    with open(f"/proc/{pid}/maps") as f:
        for line in f:
            parts = line.split(None, 5)
            if len(parts) < 5:
                continue
            rng, perms = parts[0], parts[1]
            path = parts[5].strip() if len(parts) > 5 else ""
            if perms[:2] != "rw":
                continue
            if path.startswith(("/dev/", "[vvar", "[vsyscall", "[vdso")):
                continue
            a, b = rng.split("-")
            start, end = int(a, 16), int(b, 16)
            if end - start > MAX_REGION:
                continue
            out.append((start, end))
    return out


def _iter_chunks(fd, start, end):
    """Yield (base address, data, main length). The data includes a 7-byte overlap
    so values spanning chunk boundaries are still found; main length is used for deduplication."""
    pos = start
    while pos < end:
        n = min(CHUNK, end - pos)
        want = min(n + 7, end - pos)
        try:
            data = os.pread(fd, want, pos)
        except OSError:
            data = b""
        if len(data) >= want:
            yield pos, data, n
        else:
            # Part of the region is inaccessible; fall back to page-by-page reads
            for p in range(pos, pos + n, PAGE):
                w = min(PAGE + 7, end - p)
                try:
                    d = os.pread(fd, w, p)
                except OSError:
                    continue
                if d:
                    yield p, d, min(PAGE, len(d), end - p)
        pos += n


def _read_exact(fd, addr, size):
    try:
        d = os.pread(fd, size, addr)
    except OSError:
        return None
    return d if len(d) == size else None


def read_values(fd, addrs, size, k0=0, k1=None):
    """Read values at ascending addresses, combining nearby addresses into one read.
    Returns a list of bytes or None entries."""
    if k1 is None:
        k1 = len(addrs)
    out = []
    k = k0
    while k < k1:
        a0 = addrs[k]
        j = k + 1
        while j < k1 and addrs[j] + size - a0 <= WINDOW:
            j += 1
        span = addrs[j - 1] + size - a0
        try:
            data = os.pread(fd, span, a0)
        except OSError:
            data = b""
        if len(data) >= span:
            for kk in range(k, j):
                off = addrs[kk] - a0
                out.append(data[off:off + size])
        else:
            for kk in range(k, j):
                out.append(_read_exact(fd, addrs[kk], size))
        k = j
    return out


# --------------------------------------------------------------- search

class Cand:
    """Candidates for one data type: addresses and their last known values."""
    __slots__ = ("addrs", "vals", "truncated")

    def __init__(self):
        self.addrs = array("Q")
        self.vals = bytearray()
        self.truncated = False


class Search:
    def __init__(self):
        self.types = list(DEFAULT_TYPES)
        self.data = {}
        self.prev = None

    def counts(self):
        return {t: len(c.addrs) for t, c in self.data.items()}

    def total(self):
        return sum(len(c.addrs) for c in self.data.values())


class Engine:
    def __init__(self):
        self.pid = None
        self.name = ""
        self.appid = None
        self.rfd = None
        self.wfd = None
        self.pause = True
        self._op = threading.Lock()
        self._cancel = threading.Event()
        self.searches = [Search() for _ in range(SLOTS)]
        self.slot = 0
        self.nslots = 1          # Number of search slots created (up to SLOTS)
        self.start = None        # Game process start time
        self._we_stopped = False # True only when this engine stopped the game
        self.frozen = {}
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = None
        atexit.register(self._resume_quiet)

    @property
    def search(self):
        return self.searches[self.slot]

    # ---- process attachment
    def attach(self, pid):
        if self._op.locked():
            raise EngineError("busy")
        self.detach()
        pid = int(pid)
        if not os.path.exists(f"/proc/{pid}"):
            raise EngineError("no_process")
        self.rfd = os.open(f"/proc/{pid}/mem", os.O_RDONLY)
        self.wfd = os.open(f"/proc/{pid}/mem", os.O_WRONLY)
        self.pid = pid
        self.name = proc_name(pid)
        self.appid = proc_appid(pid)
        self.start = proc_start(pid)
        self.searches = [Search() for _ in range(SLOTS)]
        self.slot = 0
        self.nslots = 1
        self._stop.clear()
        self._thread = threading.Thread(target=self._freezer, daemon=True)
        self._thread.start()

    def detach(self):
        self._resume_quiet()
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=1)
            self._thread = None
        with self._lock:
            self.frozen.clear()
        for fd in (self.rfd, self.wfd):
            if fd is not None:
                with contextlib.suppress(OSError):
                    os.close(fd)
        self.rfd = self.wfd = None
        self.pid = None
        self.name = ""
        self.appid = None

    def _need(self):
        if self.pid is None:
            raise EngineError("not_attached")
        if proc_start(self.pid) != self.start:
            raise EngineError("process_gone")

    # ---- pause the process during scans
    def _stop_proc(self):
        """Send SIGSTOP only if the game is running, then wait for it to actually stop."""
        if proc_start(self.pid) != self.start or proc_state(self.pid) in (None, "T", "t", "Z", "X"):
            return False
        try:
            os.kill(self.pid, signal.SIGSTOP)
        except (ProcessLookupError, PermissionError):
            return False
        self._we_stopped = True
        for _ in range(100):             # Up to half a second
            if proc_state(self.pid) in ("T", "t", None):
                break
            time.sleep(0.005)
        return True

    def _cont(self):
        """Resume only if this engine stopped the same process.
        The extra identity check may seem redundant, but it felt important to keep it explicit."""
        if not self._we_stopped:
            return
        self._we_stopped = False
        if self.pid is not None and proc_start(self.pid) == self.start:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.kill(self.pid, signal.SIGCONT)

    @contextlib.contextmanager
    def _paused(self):
        stopped = self._stop_proc() if self.pause else False
        try:
            yield
        finally:
            if stopped:
                self._cont()

    def _resume_quiet(self):
        with contextlib.suppress(Exception):
            self._cont()

    # ---- first scan: process all selected types in a single memory pass
    @exclusive
    def first_scan(self, text):
        self._need()
        s = self.search
        pats = {}
        for t in s.types:
            p = encode(t, text)
            if p is not None:
                pats[t] = p
        if not pats:
            raise EngineError("bad_value")
        allowed = MEM_LIMIT - (self._mem_total() - self._mem(s))   # Space not used by other search slots
        if allowed < MEM_MIN:
            raise EngineError("memory_full")
        used = 0
        res = {t: Cand() for t in pats}
        t0 = time.time()
        scanned = 0
        with self._paused():
            for start, end in read_regions(self.pid):
                for base, data, main in _iter_chunks(self.rfd, start, end):
                    if self._cancel.is_set():
                        raise Cancelled()
                    scanned += main
                    for t, p in pats.items():
                        c = res[t]
                        if c.truncated:
                            continue
                        size = len(p)
                        i = data.find(p)
                        while 0 <= i < main:
                            if (base + i) % size == 0:
                                c.addrs.append(base + i)
                                c.vals += p
                                used += 8 + size
                                if len(c.addrs) >= MAX_RESULTS or used >= allowed:
                                    c.truncated = True
                                    break
                            i = data.find(p, i + 1)
        s.prev = s.data
        s.data = res
        return {"counts": s.counts(), "mb": scanned >> 20, "sec": time.time() - t0,
                "truncated": [t for t, c in res.items() if c.truncated]}

    # ---- subsequent scan
    @exclusive
    def next_scan(self, mode, text=None):
        self._need()
        s = self.search
        if not s.data:
            raise EngineError("no_scan")
        if mode not in ("exact", "changed", "unchanged", "inc", "dec"):
            raise EngineError("bad_mode")
        new = {}
        t0 = time.time()
        with self._paused():
            for t, c in s.data.items():
                fmt, size = TYPES[t]
                unpack = struct.Struct(fmt).unpack
                pat = None
                if mode == "exact":
                    pat = encode(t, text)
                    if pat is None:
                        continue
                nc = Cand()
                nc.truncated = c.truncated
                mv = memoryview(c.vals)
                addrs = c.addrs
                n = len(addrs)
                step = 65536
                for k0 in range(0, n, step):
                    if self._cancel.is_set():
                        raise Cancelled()
                    k1 = min(n, k0 + step)
                    curs = read_values(self.rfd, addrs, size, k0, k1)
                    for off, cur in enumerate(curs):
                        if cur is None:
                            continue
                        k = k0 + off
                        prev = mv[k * size:(k + 1) * size]
                        if mode == "exact":
                            ok = cur == pat
                        elif mode == "changed":
                            ok = cur != prev
                        elif mode == "unchanged":
                            ok = cur == prev
                        elif mode == "inc":
                            ok = unpack(cur)[0] > unpack(prev)[0]
                        else:
                            ok = unpack(cur)[0] < unpack(prev)[0]
                        if ok:
                            nc.addrs.append(addrs[k])
                            nc.vals += cur
                mv.release()
                new[t] = nc
        s.prev = s.data
        s.data = new
        return {"counts": s.counts(), "sec": time.time() - t0}

    @exclusive
    def undo(self):
        s = self.search
        if s.prev is None:
            raise EngineError("nothing_to_undo")
        s.data, s.prev = s.prev, None

    @exclusive
    def reset(self):
        self.searches[self.slot] = Search()

    @exclusive
    def set_types(self, names):
        for n in names:
            if n not in TYPES:
                raise EngineError("unknown_type")
        if not names:
            raise EngineError("no_types")
        s = self.search
        s.types = list(names)
        s.data = {t: c for t, c in s.data.items() if t in names}   # Discard results for types that are no longer enabled

    def _mem(self, search):
        return sum(len(c.addrs) * (8 + TYPES[t][1]) for t, c in search.data.items())

    def _mem_total(self):
        return sum(self._mem(x) for x in self.searches)

    def cancel(self):
        self._cancel.set()

    def status(self):
        s = self.search
        alive = self.pid is not None and proc_start(self.pid) == self.start
        return {
            "attached": alive, "pid": self.pid, "name": self.name, "appid": self.appid,
            "slot": self.slot, "slots": [x.total() for x in self.searches[:self.nslots]], "max_slots": SLOTS,
            "types": list(s.types), "counts": s.counts(), "total": s.total(),
            "truncated": [t for t, c in s.data.items() if c.truncated],
            "frozen": len(self.frozen), "busy": self._op.locked(),
            "mem_mb": round(self._mem_total() / 1048576, 1), "mem_limit_mb": MEM_LIMIT >> 20,
            "can_undo": s.prev is not None,
        }

    def set_slot(self, n):
        if not 0 <= n < self.nslots:
            raise EngineError("bad_slot")
        self.slot = n

    def add_slot(self):
        if self.nslots >= SLOTS:
            raise EngineError("max_slots")
        self.nslots += 1
        self.slot = self.nslots - 1

    # ---- results
    def results(self, limit=30, offset=0):
        self._need()
        out = []
        idx = 0
        for t, c in self.search.data.items():
            n = len(c.addrs)
            if idx + n <= offset:
                idx += n
                continue
            k0 = max(0, offset - idx)
            k1 = min(n, k0 + (limit - len(out)))
            size = TYPES[t][1]
            for k in range(k0, k1):
                raw = _read_exact(self.rfd, c.addrs[k], size)
                out.append({
                    "idx": idx + k, "type": t, "addr": "0x%x" % c.addrs[k],
                    "value": None if raw is None else fmt_val(t, decode(t, raw)),
                    "frozen": (t, c.addrs[k]) in self.frozen,
                })
            idx += n
            if len(out) >= limit:
                break
        return out

    def _in_results(self, t, addr):
        c = self.search.data.get(t)
        if c is None:
            return False
        k = bisect.bisect_left(c.addrs, addr)
        return k < len(c.addrs) and c.addrs[k] == addr

    def _targets(self, targets, limit=5000, current_only=True):
        """Return (type, address) pairs for the selected targets, or all current results if empty.
        Targets used for writing or freezing must belong to the current search results."""
        out = []
        if targets:
            for item in targets:
                try:
                    t, addr = item[0], int(item[1], 16)
                except (ValueError, TypeError, IndexError):
                    raise EngineError("no_result")
                if t not in TYPES:
                    raise EngineError("unknown_type")
                if current_only and not self._in_results(t, addr):
                    raise EngineError("no_result")
                out.append((t, addr))
        else:
            for t, c in self.search.data.items():
                out.extend((t, a) for a in c.addrs)
        if len(out) > limit:
            raise EngineError("too_many", total=len(out), limit=limit)
        return out

    @exclusive
    def write(self, targets, text):
        """Write a value to all selected addresses at once (empty means all results).
        The game is paused while the values are being written."""
        self._need()
        items = self._targets(targets)
        if not items:
            raise EngineError("no_result")
        pats = {}
        done = 0
        with self._paused():
            for t, addr in items:
                if t not in pats:
                    pats[t] = encode(t, text)
                if pats[t] is None:
                    continue
                with contextlib.suppress(OSError):
                    if os.pwrite(self.wfd, pats[t], addr) == len(pats[t]):
                        done += 1
        if done == 0:
            raise EngineError("bad_value")
        return done

    @exclusive
    def freeze(self, targets, text=None):
        """Freeze the selected addresses (empty means all results) at the value in text.
        If text is omitted, each address is frozen at its own current value."""
        self._need()
        items = self._targets(targets)
        if not items:
            raise EngineError("no_result")
        found = {}
        for t, addr in items:
            pat = encode(t, text) if text else _read_exact(self.rfd, addr, TYPES[t][1])
            if pat is not None:
                found[(t, addr)] = pat
        if not found:
            raise EngineError("bad_value" if text else "unreadable")
        with self._lock:
            self.frozen.update(found)
        return len(found)

    @exclusive
    def unfreeze(self, targets=None):
        """Unfreeze the selected addresses; an empty list clears all frozen values."""
        with self._lock:
            if targets:
                for key in self._targets(targets, current_only=False):
                    self.frozen.pop(key, None)
            else:
                self.frozen.clear()

    def _game_exited(self):
        """Handle game exit: close file descriptors and clear frozen values.
        If an operation is in progress, try again later."""
        if not self._op.acquire(blocking=False):
            return False
        try:
            with self._lock:
                self.frozen.clear()
            for fd in (self.rfd, self.wfd):
                if fd is not None:
                    with contextlib.suppress(OSError):
                        os.close(fd)
            self.rfd = self.wfd = None
            self.pid = None
            self.name = ""
            self.appid = None
            self._we_stopped = False
        finally:
            self._op.release()
        return True

    def _freezer(self):
        tick = 0
        while not self._stop.is_set():
            with self._lock:
                items = list(self.frozen.items())
            for (_, addr), pat in items:
                with contextlib.suppress(OSError, TypeError):
                    os.pwrite(self.wfd, pat, addr)
            tick += 1
            if tick % 10 == 0 and self.pid is not None and proc_start(self.pid) != self.start:
                if self._game_exited():
                    return
            self._stop.wait(0.03)
