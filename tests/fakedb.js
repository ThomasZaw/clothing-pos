// A very small stand-in for the browser's database, so log.js can be tested without a browser.
// Two calls to openShop with the same name behave like two windows of the same shop.
// Like the real one, it writes everything of a transaction or nothing, and no id can be there twice.
const databases = new Map();
const channels = new Set();

const answer = (work) => {
  const request = {};
  setTimeout(() => {
    try {
      request.result = work();
      request.onsuccess?.();
    } catch (error) {
      request.error = error;
      request.onerror?.();
    }
  });
  return request;
};

function database(rows) {
  return {
    createObjectStore: () => ({ createIndex() {} }),
    transaction() {
      const transaction = {};
      const from = (range) => [...rows.list].filter(([key]) => !range || key > range.above);
      let draft = null;
      const write = () => (draft ??= new Map(rows.list));
      setTimeout(() => setTimeout(() => {
        if (transaction.error) return transaction.onabort?.();
        if (draft) rows.list = draft;
        transaction.oncomplete?.();
      }));
      transaction.objectStore = () => ({
        getAll: (range, most) => answer(() => structuredClone(from(range).slice(0, most).map(([, record]) => record))),
        getAllKeys: (range, most) => answer(() => from(range).slice(0, most).map(([key]) => key)),
        clear: () => write().clear(),
        add(record) {
          if ([...write().values()].some((r) => r.id === record.id)) transaction.error ??= new Error('That id is already there');
          write().set((rows.last += 1), structuredClone(record));
        },
      });
      return transaction;
    },
  };
}

globalThis.IDBKeyRange = { lowerBound: (above) => ({ above }) };
globalThis.indexedDB = {
  open(name) {
    if (!databases.has(name)) databases.set(name, { last: 0, list: new Map() });
    return answer(() => database(databases.get(name)));
  },
};
globalThis.BroadcastChannel = class {
  constructor(name) {
    this.name = name;
    channels.add(this);
  }
  postMessage(data) {
    for (const other of channels) {
      if (other !== this && other.name === this.name) setTimeout(() => other.onmessage?.({ data }));
    }
  }
};
export const savedIn = (name) => [...databases.get(name).list.values()];
