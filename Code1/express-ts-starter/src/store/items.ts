import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

/* ================= TYPES ================= */

/**
 * Represents an item that can be purchased.
 * @field id unique identifier
 * @field name display name
 * @field stock display number of items
 * @field priceSek price in SEK
 * @field tags optional categorization labels
 * @invariant id is unique among all stored items
 * @invariant priceSek is a non-negative number
 */
export type Item = {
  id: string;
  name: string;
  stock: number;
  priceSek: number;
  tags?: string[];
};

/* ================= STORAGE ================= */
const ITEMS_FILE = process.env.ITEMS_FILE || "items.json";
const DATA_PATH = path.join(process.cwd(), "data", ITEMS_FILE);

/**
 * In-process write lock to serialize all writers.
 * Prevents "read -> modify -> write" collisions when multiple requests write near-simultaneously.
 * @invariant only one writer executes its critical section at a time (within the same Node process)
 * @algorithm Promise-queue (FIFO) mutual exclusion pattern (single-process async lock).
 */
let writeQueue: Promise<void> = Promise.resolve();

/* ================= FILE HELPERS ================= */

/**
 * Ensures the data directory and items JSON file exist.
 * Creates them if missing.
 * @precondition process has permission to create directories/files under DATA_PATH
 * @invariant after execution, DATA_PATH exists and contains at least a valid JSON array string
 */
function ensureDataFileExists() {
  const dir = path.dirname(DATA_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DATA_PATH)) fs.writeFileSync(DATA_PATH, "[]", "utf-8");
}

/**
 * Loads items from disk.
 * @returns array of Item objects
 * @precondition DATA_PATH contains valid JSON that parses to an array
 * @throws Error if file JSON is not an array
 * @invariant does not mutate any stored items in memory (pure read)
 * @algorithm Synchronous file read + JSON parse.
 */
function readItemsFromFile(): Item[] {
  ensureDataFileExists();
  const raw = fs.readFileSync(DATA_PATH, "utf-8");
  const parsed = JSON.parse(raw);

  if (!Array.isArray(parsed)) throw new Error("items.json must contain an array");
  return parsed as Item[];
}

/**
 * Persists items to disk.
 * @param items array to write
 * @precondition items is JSON-serializable
 * @invariant overwrites the entire file with the new snapshot
 * @algorithm Synchronous full snapshot write (JSON.stringify with indentation).
 */
function writeItemsToFile(items: Item[]) {
  ensureDataFileExists();
  fs.writeFileSync(DATA_PATH, JSON.stringify(items, null, 2), "utf-8");
}

/**
 * Runs a function under the global write lock.
 * Ensures that all writers execute sequentially.
 * @param fn critical section that reads/modifies/writes items
 * @returns the return value of fn
 * @precondition fn is side-effect safe to run exactly once in a serialized context
 * @invariant lock is always released even if fn throws
 * @algorithm Promise chaining mutex: each writer waits for the previous to release.
 */
async function withWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));

  const prev = writeQueue;
  writeQueue = writeQueue.then(() => gate);

  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

/* ================= READ API ================= */

/**
 * Retrieves all items currently stored on disk.
 * @returns array of all items
 * @invariant does not mutate stored items (read-only operation)
 */
export function getAllItems(): Item[] {
  return readItemsFromFile();
}

/**
 * Searches items using a case-insensitive substring match over:
 * id, name, and tags (joined by spaces).
 * @param query search string
 * @returns matching items; returns [] for empty/whitespace query
 * @precondition query is a string
 * @invariant does not mutate stored items (read-only operation)
 * @algorithm Linear scan + substring match (O(n * m)) using a composed "haystack" string.
 */
export function searchItems(query: string): Item[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const items = readItemsFromFile();

  return items.filter((it) => {
    const haystack = `${it.id} ${it.name} ${(it.tags ?? []).join(" ")}`.toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * Retrieves a single item by id.
 * @param id item identifier
 * @returns the Item if found, otherwise undefined
 * @precondition id is a string
 * @invariant does not mutate stored items (read-only operation)
 * @algorithm Linear search (Array.find).
 */
export function getItemById(id: string): Item | undefined {
  const items = readItemsFromFile();
  return items.find((x) => x.id === id);
}

/* ================= WRITE API ================= */

/**
 * Creates and persists a new item.
 * If input.id is not provided, a derived slug + random suffix is generated.
 * @param input item fields excluding id, plus optional id override
 * @returns the created Item
 * @precondition input.name is a non-empty string after trimming
 * @precondition input.priceSek is a non-negative number
 * @throws Error if name is missing/empty
 * @throws Error if priceSek is not a non-negative number
 * @throws Error if computed/provided id already exists
 * @invariant on success, items.json contains the new item exactly once
 * @algorithm
 * - Uses a write lock to serialize writes (withWriteLock)
 * - Generates id using slugify-ish transform + crypto.randomUUID suffix (collision resistant)
 */
export async function addItem(input: Omit<Item, "id"> & { id?: string }): Promise<Item> {
  return withWriteLock(() => {
    const items = readItemsFromFile();

    const name = input.name?.trim();
    if (!name) throw new Error("Item name is required");

    if (typeof input.priceSek !== "number" || input.priceSek < 0) {
      throw new Error("priceSek must be a non-negative number");
    }

    const rawId = typeof input.id === "string" ? input.id : "";
    const id = (rawId.trim() || `${name.toLowerCase().replace(/\s+/g, "-")}-${crypto.randomUUID().slice(0, 6)}`);

    if (items.some((x) => x.id === id)) throw new Error("Item id already exists");

    const item: Item = {
      id,
      name,
      stock: input.stock,
      priceSek: input.priceSek,
      tags: input.tags ?? [],
    };

    items.push(item);
    writeItemsToFile(items);
    return item;
  });
}

/**
 * Updates an existing item by id with a partial patch.
 * @param id item identifier
 * @param patch partial update (name/priceSek/tags)
 * @returns the updated Item
 * @precondition id is a string
 * @precondition patch only includes fields in { name, priceSek, tags }
 * @throws Error if item is not found
 * @throws Error if patch.name is provided but becomes empty after trimming
 * @throws Error if patch.priceSek is provided but is not a non-negative number
 * @invariant id of the item never changes
 * @invariant on success, exactly one stored item with matching id is modified
 * @algorithm
 * - Uses a write lock to serialize writes (withWriteLock)
 * - Locates target by findIndex and updates fields conditionally
 */
export async function updateItem(
  id: string,
  patch: Partial<Omit<Item, "id">>
): Promise<Item> {
  return withWriteLock(() => {
    const items = readItemsFromFile();
    const idx = items.findIndex((x) => x.id === id);
    if (idx === -1) throw new Error("Item not found");

    const current = items[idx];

    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new Error("name cannot be empty");
      current.name = name;
    }

    if (patch.priceSek !== undefined) {
      if (typeof patch.priceSek !== "number" || patch.priceSek < 0) {
        throw new Error("priceSek must be a non-negative number");
      }
      current.priceSek = patch.priceSek;
    }

    if (patch.stock !== undefined) {
      const stock = Number(patch.stock)
      if (!Number.isInteger(stock) || stock < 0) {
        throw new Error ("stock must be a non-negative");
      }
      current.stock = patch.stock;
    }

    if (patch.tags !== undefined) {
      current.tags = patch.tags;
    }

    items[idx] = current;
    writeItemsToFile(items);
    return current;
  });
}

/**
 * Deletes an item by id.
 * @param id item identifier
 * @returns { ok: true } if deletion succeeds
 * @precondition id is a string
 * @throws Error if item is not found
 * @invariant on success, no stored item has the deleted id
 * @algorithm Uses filter to remove the item and checks length to detect "not found".
 */
export async function deleteItem(id: string): Promise<{ ok: true }> {
  return withWriteLock(() => {
    const items = readItemsFromFile();
    const next = items.filter((x) => x.id !== id);
    if (next.length === items.length) throw new Error("Item not found");
    writeItemsToFile(next);
    return { ok: true };
  });
}

/**
 *
 * Removes a specified amount of stock from an item in the items database.
 * The function finds the item by name, validates the requested amount,
 * decreases the stock, and writes the updated item list back to the file.
 * @param itemName - The name of the item
 * @param amount - The amount to remove. Must be > 0 and not exceed the stock of the item.
 * @returns - true if the stock was successfully updated
 * @throws Error if item does not exist
 * @throws Error if the amount is less than or equal to 0
 * @throws Error if the amount exceeds the available stock.
 */
export function removeStock(itemName: string, amount: number){
  const items = readItemsFromFile();
  const item = items.find(it => it.name === itemName);
  if (!item) throw new Error(`Unknown item`)
  if (amount <= 0) throw new Error ("Invalid amount");
  if (amount > item.stock) throw new Error(`Not enough stock`)
  
    item.stock -= amount;

  writeItemsToFile(items);
  return true;
}

/**
 *
 * Adds a specified amount of stock to an existing item in the items database.
 * The function validates the item and amount, increases the stock value,
 * and writes the updated items list back to the file. The update is performed
 * inside a write lock to prevent concurrent write conflicts.
 * @param itemName - The name of an item
 * @param amount - The amount of stock to add
 * @returns Nothing
 * @throws Error if the items does not exist
 * @throws Error if the amount is less than or equal to 0
 */
export function addStock(itemName: string, amount: number) {
  return withWriteLock(() => {
    const items =  readItemsFromFile();

    const item = items.find((it) => it.name === itemName);
    if (!item) throw new Error ("unknown item")
    
    if (amount <= 0) throw new Error ("Invalid amount");

    item.stock += amount

    writeItemsToFile(items)
  });
}