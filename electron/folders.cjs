'use strict';

/** A folder key that survives Windows' case-insensitive paths and slashes. */
const folderKey = (value) => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * The library was scanned folder by folder, so a child folder that was added
 * next to its parent had every one of its files read twice – and the list grew
 * a copy of each book per overlapping folder. Keep one entry per folder, and
 * skip a folder that is already inside another one that will be walked anyway.
 */
function uniqueFolders(folders) {
  const list = (folders || []).filter((f) => typeof f === 'string' && f.trim());
  const unique = [];
  const keys = new Set();
  for (const folder of list) {
    const key = folderKey(folder);
    if (keys.has(key)) continue;
    keys.add(key);
    unique.push(folder);
  }
  const inside = (child, parent) => {
    const c = folderKey(child);
    const p = folderKey(parent);
    return c !== p && c.startsWith(`${p}/`);
  };
  return unique.filter((folder) => !unique.some((other) => inside(folder, other)));
}

module.exports = { folderKey, uniqueFolders };
