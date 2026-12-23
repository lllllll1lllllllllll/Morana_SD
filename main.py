import asyncio
import json
import os
import sys

import decky

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import engine as E  # noqa: E402


class Plugin:
    eng: "E.Engine"

    async def _main(self):
        self.eng = E.Engine()
        self.covers = {}
        self.version = self._read_version()
        decky.logger.info(f"Morana v{self.version} запущен")

    def _read_version(self):
        try:
            path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "package.json")
            with open(path, encoding="utf-8") as f:
                return json.load(f).get("version", "?")
        except Exception:
            return "?"

    async def _unload(self):
        self.eng.detach()   # заодно вернёт игру в работу, если она стояла на паузе

    async def _uninstall(self):
        pass

    async def _run(self, fn, *args):
        """Тяжёлое выполняем в потоке, чтобы интерфейс не зависал; ошибки отдаём как данные."""
        loop = asyncio.get_running_loop()
        try:
            data = await loop.run_in_executor(None, lambda: fn(*args))
            return {"ok": True, "data": data}
        except E.Cancelled:
            return {"ok": False, "error": "cancelled"}
        except E.EngineError as e:
            return {"ok": False, "error": e.code, "params": e.params}
        except Exception as e:
            decky.logger.exception("Непредвиденная ошибка")
            return {"ok": False, "error": "internal", "detail": f"{type(e).__name__}: {e}"}

    # --- состояние и выбор процесса
    async def status(self):
        r = await self._run(self.eng.status)
        if r["ok"]:
            r["data"]["version"] = self.version
        return r

    async def games(self):
        return await self._run(E.list_processes)

    async def cover(self, appid: str):
        """Обложка игры из кэша Steam; найденное запоминаем, чтобы не читать диск повторно."""
        if appid in self.covers:
            return {"ok": True, "data": self.covers[appid]}
        home = getattr(decky, "DECKY_USER_HOME", "/home/deck")
        r = await self._run(E.find_cover, home, appid)
        if r["ok"] and r["data"]:
            self.covers[appid] = r["data"]
        return r

    async def attach(self, pid: int):
        return await self._run(self.eng.attach, pid)

    # --- поиск
    async def first_scan(self, value: str):
        return await self._run(self.eng.first_scan, value)

    async def next_scan(self, mode: str, value: str):
        return await self._run(self.eng.next_scan, mode, value or None)

    async def undo(self):
        return await self._run(self.eng.undo)

    async def reset(self):
        return await self._run(self.eng.reset)

    async def set_types(self, types: list):
        return await self._run(self.eng.set_types, types)

    async def set_slot(self, slot: int):
        return await self._run(self.eng.set_slot, slot)

    async def add_slot(self):
        return await self._run(self.eng.add_slot)

    async def cancel(self):
        self.eng.cancel()
        return {"ok": True, "data": None}

    # --- результаты, запись, заморозка
    async def results(self, limit: int):
        return await self._run(self.eng.results, limit)

    async def write(self, targets: list, value: str):
        return await self._run(self.eng.write, targets, value)

    async def freeze(self, targets: list, value: str):
        return await self._run(self.eng.freeze, targets, value or None)

    async def unfreeze(self, targets: list):
        return await self._run(self.eng.unfreeze, targets)
