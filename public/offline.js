const OfflineDB = (() => {
  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('shopsmart', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('products', { keyPath: 'id' });
        db.createObjectStore('queue', { keyPath: 'id', autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    saveProducts: list => run('products', 'readwrite', s => {
      s.clear();
      list.forEach(p => s.put(p));
    }),
    getProducts: () => run('products', 'readonly', s => s.getAll())
  };
})();