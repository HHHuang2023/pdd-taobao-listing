function openSettings() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pdd-listing-settings', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function setting(key, ...value) {
  const db = await openSettings();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('settings', value.length ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('settings');
      const request = value.length ? store.put(value[0], key) : store.get(key);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error || request.error);
    });
  } finally {
    db.close();
  }
}

