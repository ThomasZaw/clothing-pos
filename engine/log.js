import { rehearse, strictRebuild } from './check.js';
import { NotAllowed, sameDay } from './rules.js';
import { apply, emptyShop } from './state.js';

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

// onReset runs when another tab replaced everything, for example with a backup.
export async function openShop(name, onReset) {
  const db = await openDatabase(name);
  const tabs = new BroadcastChannel(name);
  const listeners = new Set();
  let shop = emptyShop();
  let firstKey;
  let lastKey = 0;
  const saved = new Map();

  // Reads only what is new, for example a sale made in another tab.
  async function catchUp() {
    const store = db.transaction('records').objectStore('records');
    const range = IDBKeyRange.lowerBound(lastKey, true);
    const [[first], keys, records] = await Promise.all([
      wait(store.getAllKeys(null, 1)), wait(store.getAllKeys(range)), wait(store.getAll(range)),
    ]);
    // Another window opened a backup. Its records must not mix with the shop I still show.
    if (firstKey !== undefined && first !== firstKey) {
      onReset();
      throw new NotAllowed('This shop was just replaced in another window.');
    }
    firstKey = first;
    records.forEach((record) => apply(shop, record));
    lastKey = keys.at(-1) ?? lastKey;
    if (records.length) tell();
  }
  const tell = () => listeners.forEach((listener) => listener());
  const oneAtATime = (work) => navigator.locks.request(name, work);

  async function write(records, clear = false) {
    // "strict" asks the browser to wait for the disk before it says the sale is saved.
    const transaction = db.transaction('records', 'readwrite', { durability: 'strict' });
    const store = transaction.objectStore('records');
    if (clear) store.clear();
    for (const record of records) store.add(record);
    await finished(transaction);
  }

  tabs.onmessage = ({ data }) => (data === 'reset' ? onReset() : catchUp().catch(console.error));
  await catchUp();

  return {
    get shop() {
      return shop;
    },
    // The number of the newest record here. A question like "replace everything?" is only about records up to this one.
    get last() {
      return lastKey;
    },
    isEmpty: () => !shop.seen.size,

    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Checks the rule against the newest shop, saves the record, then shows it.
    // The id is made when the form opens, so tapping twice saves once.
    // The same id with a different form is not a double tap, so nobody may think it was saved.
    run: (rule, by, input, id = crypto.randomUUID()) =>
      oneAtATime(async () => {
        await catchUp();
        const form = JSON.stringify(input);
        if (shop.seen.has(id)) {
          if (saved.get(id) === form) return id;
          throw new NotAllowed('This was already saved in another window. Close it and look again.');
        }
        if (by && !shop.staff[by]?.active) throw new NotAllowed('This person cannot sign in any more.');
        sameDay(shop, input?.day);
        const record = { id, at: Date.now(), by, ...rule(shop, by, input) };
        try {
          rehearse(shop, record);
        } catch (error) {
          // This is a bug, not a mistake by staff. A record nobody can read would lock the shop.
          console.error(error);
          throw new NotAllowed('Something does not add up, so nothing was saved. Load the page again and try once more.');
        }
        await write([record]);
        saved.set(id, form);
        await catchUp();
        tabs.postMessage('new');
        return id;
      }),

    async exportRecords() {
      return wait(db.transaction('records').objectStore('records').getAll());
    },

    // The first records of a new shop. If another window was faster, its shop stays.
    begin: (records) =>
      oneAtATime(async () => {
        await catchUp();
        if (shop.seen.size) return false;
        await write(records);
        await catchUp();
        tabs.postMessage('new');
        return true;
      }),

    // seen is the newest record when the person was asked. Anything saved after that would be lost without a word.
    replaceWith: (records, seen) =>
      oneAtATime(async () => {
        await catchUp();
        if (seen !== undefined && seen !== lastKey) throw new NotAllowed('Something was just saved in another window. Look at it, then try again.');
        await write(records, true);
        shop = emptyShop();
        firstKey = undefined;
        lastKey = 0;
        await catchUp();
        tabs.postMessage('reset');
      }),
  };
}

// One number made from all the letters of the file. It finds a file that was cut or changed by accident.
// It is no lock: somebody who wants to cheat can work it out again.
function fingerprint(text) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}
const sealOf = (records) => ({ count: records.length, mark: fingerprint(JSON.stringify(records)) });

export const toBackup = (records) => JSON.stringify({ app: 'zx-pos', version: 1, seal: sealOf(records), records });

// shop is what the file would give us. isWhole is null for an older file, because it does not say how long it was.
export function readBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('This file is not a backup.');
  }
  if (file?.app !== 'zx-pos' || !Array.isArray(file.records)) throw new Error('This file is not a backup.');
  if (file.version !== 1) throw new Error('This backup is from a newer version.');
  const isWhole = file.seal ? JSON.stringify(file.seal) === JSON.stringify(sealOf(file.records)) : null;
  try {
    if (isWhole === false) throw new Error('The file is not the one that was saved.');
    return { records: file.records, shop: strictRebuild(file.records), isWhole };
  } catch {
    throw new Error('This backup is damaged. Nothing was changed.');
  }
}
export const fromBackup = (text) => readBackup(text).records;
