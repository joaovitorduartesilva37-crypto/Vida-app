// db.js — camada de persistência 100% local (IndexedDB)
// Nenhum dado sai do dispositivo. Sem servidor, sem API, sem nuvem.

const DB_NAME = "vida-db";
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;

      if (!db.objectStoreNames.contains("transactions")) {
        const s = db.createObjectStore("transactions", { keyPath: "id", autoIncrement: true });
        s.createIndex("date", "date");
      }
      if (!db.objectStoreNames.contains("habits")) {
        db.createObjectStore("habits", { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains("habit_completions")) {
        const s = db.createObjectStore("habit_completions", { keyPath: "id", autoIncrement: true });
        s.createIndex("habit_id", "habit_id");
        s.createIndex("date", "date");
        s.createIndex("habit_date", ["habit_id", "date"], { unique: true });
      }
      if (!db.objectStoreNames.contains("journal_entries")) {
        const s = db.createObjectStore("journal_entries", { keyPath: "id", autoIncrement: true });
        s.createIndex("date", "date", { unique: true });
      }
    };

    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

let dbPromise = null;
function getDB() {
  if (!dbPromise) dbPromise = openDB();
  return dbPromise;
}

function tx(storeName, mode) {
  return getDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const DB = {
  async add(store, obj) {
    const s = await tx(store, "readwrite");
    const id = await reqToPromise(s.add(obj));
    return { ...obj, id };
  },

  async put(store, obj) {
    const s = await tx(store, "readwrite");
    const id = await reqToPromise(s.put(obj));
    return { ...obj, id };
  },

  async delete(store, id) {
    const s = await tx(store, "readwrite");
    await reqToPromise(s.delete(id));
  },

  async get(store, id) {
    const s = await tx(store, "readonly");
    return reqToPromise(s.get(id));
  },

  async getAll(store) {
    const s = await tx(store, "readonly");
    return reqToPromise(s.getAll());
  },

  async getByIndex(store, indexName, value) {
    const s = await tx(store, "readonly");
    const idx = s.index(indexName);
    return reqToPromise(idx.getAll(value));
  },

  // Exporta tudo (backup manual em JSON)
  async exportAll() {
    const stores = ["transactions", "habits", "habit_completions", "journal_entries"];
    const out = {};
    for (const s of stores) out[s] = await this.getAll(s);
    out.exported_at = new Date().toISOString();
    return out;
  },

  // Importa um backup gerado pelo exportAll (substitui os dados atuais)
  async importAll(data) {
    const db = await getDB();
    const stores = ["transactions", "habits", "habit_completions", "journal_entries"];
    const transaction = db.transaction(stores, "readwrite");
    for (const s of stores) {
      const os = transaction.objectStore(s);
      os.clear();
      for (const item of data[s] || []) os.put(item);
    }
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  },
};
