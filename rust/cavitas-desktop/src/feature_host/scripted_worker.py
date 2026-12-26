"""A worker that misbehaves on request, for the host's tests; Python's own library only."""
import json
import os
import shutil
import sys
import threading
import time

waiting = []
cancelled = set()
speaking = threading.Lock()


def say(**message):
    with speaking:
        print(json.dumps({"jsonrpc": "2.0", **message}), flush=True)


def report(number, done, total):
    say(method="progress", params={"id": number, "done": done, "total": total})


def result(number, **given):
    say(id=number, result={"values": {}, "arrays": {}, "layers": {}, "layerArrays": {}, **given})


def until_cancelled(number):
    while number not in cancelled:
        report(number, 1, 2)
        time.sleep(0.02)
    say(id=number, error={"code": -32800, "message": "cancelled"})


for line in sys.stdin:
    message = json.loads(line)
    number, method, given = message.get("id"), message["method"], message["params"]
    if method == "initialize":
        if "refuses" in sys.argv:
            say(id=number, error={"code": -32000, "message": "msd could not be imported"})
        else:
            say(id=number, result={"protocol": 2 if "newer" in sys.argv else 1, "cavitas": "0", "commands": []})
    elif method == "cancel":
        cancelled.add(given["id"])
    elif given["command"] == "echo":
        result(number, values=given)
    elif given["command"] == "together":
        waiting.append((number, given["parameters"]["name"]))
        if len(waiting) == 3:
            for number, name in reversed(waiting):
                report(number, len(name), 9)
                result(number, values={"name": name})
    elif given["command"] == "slow":
        threading.Thread(target=until_cancelled, args=(number,), daemon=True).start()
    elif given["command"] == "stuck":
        report(number, 1, 2)
    elif given["command"] == "noise":
        with speaking:
            print("a banner\n{\"jsonrpc\": \"2.0\", \"id\": 99999, \"result\": 1}\n[1, 2]\n{\"jsonrpc\": \"2.0\", \"id\": 1}", flush=True)
        result(number, values={"heard": True})
    elif given["command"] == "array":
        shutil.copy(os.path.join(given["folder"], given["positions"]), os.path.join(given["folder"], "array-0.npy"))
        result(number, arrays={"positions": given["parameters"].get("file", "array-0.npy")})
    elif given["command"] == "die":
        report(number, 1, 2)
        print("first words\nlast words", file=sys.stderr, flush=True)
        os._exit(3)
