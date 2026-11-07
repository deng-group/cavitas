"""The notebook's half of the frame store: where a sandboxed viewer keeps the frames it fetched.

A streamed run's pieces are kept in the browser as they arrive (``web/src/state/frame-store.ts``), so a stretch
played once replays, and reloads, from disk rather than the kernel. A notebook shows the viewer in an iframe
sandboxed without ``allow-same-origin``: its origin is opaque, and it has neither a private file system nor
IndexedDB. So it asks the window holding it, which keeps the same store on the notebook's own origin and answers
``{cavitas: "frame-store", id, op}`` messages with the seven operations of ``frame-store-backends.ts``: ``hello``,
``runs``, ``names``, ``read``, ``write``, ``remove`` and ``estimate``. Bytes cross as transferred buffers.

It is written beside the frame as the settings bridge is (:func:`cavitas.studio.transport.storage_bridge`), in the
plain frame and the widget alike, and installed once a document however many viewers the notebook holds. A
notebook that strips scripts never runs it, and the page then fetches every piece from the kernel and says why in
its Cache app.
"""

FRAME_STORE_HOST = r"""
  if (!window.__cavitasFrameStore) {
    const ROOT = "cavitas-frames";
    const missing = (error) => error && (error.name === "NotFoundError" || error.name === "TypeMismatchError");
    const estimate = async (persist) => {
      const storage = navigator.storage;
      let persisted = false;
      try { persisted = persist && storage.persist ? await storage.persist() : await storage.persisted(); } catch {}
      let usage = 0, quota = 0;
      try { ({ usage = 0, quota = 0 } = await storage.estimate()); } catch {}
      return { usage, quota, persisted };
    };
    const opfs = async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
      const listed = async (handle, kind) => {
        const out = [];
        for await (const [name, entry] of handle.entries()) if (entry.kind === kind) out.push(name);
        return out;
      };
      const folder = (run, create) => root.getDirectoryHandle(run, { create });
      return {
        kind: "opfs",
        runs: () => listed(root, "directory"),
        names: (run) => folder(run, false).then((handle) => listed(handle, "file"), (error) => { if (missing(error)) return []; throw error; }),
        read: async (run, name) => {
          try {
            return await (await (await (await folder(run, false)).getFileHandle(name)).getFile()).arrayBuffer();
          } catch (error) {
            if (missing(error)) return null;
            throw error;
          }
        },
        write: async (run, name, bytes) => {
          const writable = await (await (await folder(run, true)).getFileHandle(name, { create: true })).createWritable();
          try {
            await writable.write(bytes);
            await writable.close();
          } catch (error) {
            try { await writable.abort(); } catch {}
            throw error;
          }
        },
        remove: async (run) => {
          for (const name of run === null ? await listed(root, "directory") : [run]) {
            try { await root.removeEntry(name, { recursive: true }); } catch (error) { if (!missing(error)) throw error; }
          }
        },
      };
    };
    const indexedDb = async () => {
      const asked = (request) => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const opening = indexedDB.open(ROOT, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore("pieces");
      const db = await asked(opening);
      const store = (mode) => db.transaction("pieces", mode).objectStore("pieces");
      const within = (run) => IDBKeyRange.bound([run, ""], [run, "￿"]);
      const done = (pieces) => new Promise((resolve, reject) => {
        pieces.transaction.oncomplete = () => resolve();
        pieces.transaction.onabort = pieces.transaction.onerror = () => reject(pieces.transaction.error);
      });
      return {
        kind: "indexeddb",
        runs: async () => [...new Set((await asked(store("readonly").getAllKeys())).map(([run]) => run))],
        names: async (run) => (await asked(store("readonly").getAllKeys(within(run)))).map(([, name]) => name),
        read: async (run, name) => (await asked(store("readonly").get([run, name]))) ?? null,
        write: async (run, name, bytes) => {
          const pieces = store("readwrite");
          pieces.put(bytes, [run, name]);
          await done(pieces);
        },
        remove: async (run) => {
          const pieces = store("readwrite");
          if (run === null) pieces.clear(); else pieces.delete(within(run));
          await done(pieces);
        },
      };
    };
    window.__cavitasFrameStore = opfs().catch(indexedDb).catch(() => null);
    window.addEventListener("message", async (event) => {
      const data = event.data;
      if (!data || data.cavitas !== "frame-store" || typeof data.op !== "string" || !event.source) return;
      const reply = (fields, transfer = []) =>
        event.source.postMessage({ cavitas: "frame-store", id: data.id, ...fields }, "*", transfer);
      try {
        const store = await window.__cavitasFrameStore;
        if (data.op === "hello") return reply({ ok: true, value: store ? store.kind : null });
        if (!store) throw new Error("the notebook's window has no storage of its own");
        if (data.op === "estimate") return reply({ ok: true, value: await estimate(Boolean(data.persist)) });
        if (data.op === "read") {
          const bytes = await store.read(data.run, data.name);
          return reply({ ok: true, value: bytes }, bytes ? [bytes] : []);
        }
        if (data.op === "runs") return reply({ ok: true, value: await store.runs() });
        if (data.op === "names") return reply({ ok: true, value: await store.names(data.run) });
        if (data.op === "write") return reply({ ok: true, value: await store.write(data.run, data.name, data.bytes) });
        if (data.op === "remove") return reply({ ok: true, value: await store.remove(data.run) });
        throw new Error(`no such frame-store operation: ${data.op}`);
      } catch (error) {
        reply({ ok: false, error: { name: (error && error.name) || "Error", message: String((error && error.message) || error) } });
      }
    });
  }
"""
