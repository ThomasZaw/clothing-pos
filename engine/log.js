import { checkBalance } from './ledger.js';
import { apply, emptyShop, rebuild } from './state.js';

// Keeps the records in the browser (IndexedDB) and gives the screen a shop that is always up to date.

const wait = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });

function openDatabase(name) {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const store = request.result.createObjectStore('records', { autoIncrement: true });
    store.createIndex('id', 'id', { unique: true });
  };
  return wait(request);
}

export async function openShop(name) {
  const db = await openDatabase(name);
  const tabs = new BroadcastChannel(name);
  const listeners = new Set();
  let shop = emptyShop();
  let lastKey = 0;

  // Reads only what is new, for example a sale made in another tab.
  async function catchUp() {
    const store = db.transaction('records').objectStore('records');
    const range = IDBKeyRange.lowerBound(lastKey, true);
    const [keys, records] = await Promise.all([wait(store.getAllKeys(range)), wait(store.getAll(range))]);
    records.forEach((record) => apply(shop, record));
    lastKey = keys.at(-1) ?? lastKey;
    if (records.length) tell();
  }
  const tell = () => listeners.forEach((listener) => listener());
  const oneAtATime = (work) => navigator.locks.request(name, work);

  async function write(records, clear = false) {
    // "strict" means the browser waits for the disk, so a power cut cannot lose a paid sale.
    const transaction = db.transaction('records', 'readwrite', { durability: 'strict' });
    const store = transaction.objectStore('records');
    if (clear) store.clear();
    for (const record of records) store.add(record);
    await finished(transaction);
  }

  tabs.onmessage = ({ data }) => (data === 'reset' ? location.reload() : catchUp());
  await catchUp();

  return {
    get shop() {
      return shop;
    },
    isEmpty: () => !shop.seen.size,

    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Checks the rule against the newest shop, saves the record, then shows it.
    // The id is made when the form opens, so tapping twice saves once.
    run: (rule, by, input, id = crypto.randomUUID()) =>
      oneAtATime(async () => {
        await catchUp();
        if (shop.seen.has(id)) return id;
        const record = { id, at: Date.now(), by, ...rule(shop, by, input) };
        checkBalance(record);
        await write([record]);
        await catchUp();
        tabs.postMessage('new');
        return id;
      }),

    async exportRecords() {
      return wait(db.transaction('records').objectStore('records').getAll());
    },

    // The new records are built into a full shop first. If anything is wrong, nothing is replaced.
    replaceWith: (records) =>
      oneAtATime(async () => {
        const next = rebuild(records);
        await write(records, true);
        shop = emptyShop();
        lastKey = 0;
        await catchUp();
        tabs.postMessage('reset');
        return next;
      }),
  };
}

export const toBackup = (records) => JSON.stringify({ app: 'zx-pos', version: 1, records });

export function fromBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('This file is not a backup.');
  }
  if (file?.app !== 'zx-pos' || !Array.isArray(file.records)) throw new Error('This file is not a backup.');
  if (file.version !== 1) throw new Error('This backup is from a newer version.');
  try {
    const shop = rebuild(file.records);
    if (!shop.settings.name || !Object.keys(shop.staff).length) throw new Error();
  } catch {
    throw new Error('This backup is damaged. Nothing was changed.');
  }
  return file.records;
}
