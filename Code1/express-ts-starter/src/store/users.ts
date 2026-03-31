import { ch_empty, ch_lookup, ch_insert, type ChainingHashtable } from "../lib/hashtables";
import { pair, head, tail, type Pair } from "../lib/list";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { getAllItems, addStock, removeStock } from "./items";


/* ================= TYPES ================= */

export type FoodItem = Pair<string, number>;

export type Purchase = {
  items: FoodItem[];
  total_sum: number;
  time: number;
};

export type Person = {
  username: string;
  passwordHash: string;
  basket: FoodItem[];
  purchases: Purchase[];
  isAdmin: boolean;
  last_activity: number | null;
};

/* ================= HASHTABLE ================= */

const SIZE = 1000;

/**
 * Takes in a username of type string and converts it into a number.
 * When creating the hash it goes through each letter in the string and
 * converts it into the letters ASCII number.
 * @param Username the username to hash
 * @precondition username is a string
 * @returns a non-negative integer
 * @invariant equal usernames always produce equal hash values
 */
function hash_func(username: string): number {
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    hash = hash * 31 + username.charCodeAt(i);
  }
  return Math.abs(hash) % SIZE;
}

/**
 * Creates a new empty chaining hash table for storing users.
 * @returns an empty ChainingHashtable
 */
function create_hashtable(): ChainingHashtable<string, Person> {
  return ch_empty<string, Person>(SIZE, hash_func);
}

const usersTable = create_hashtable();
const DATA_PATH = path.join(process.cwd(), "data", "users.json");

/* ================= SESSION STORAGE ================= */

const sessions = new Map<string, string>(); // token -> username

/* ================= PASSWORD HASHING ================= */

/**
 * Hashes a password using PBKDF2 with SHA-256.
 * If no salt is provided a random 16-byte salt is generated.
 * @param password the password
 * @param salt (optional) hexadecimal string
 * @precondition passsword is a string
 * @returns a string
 */
function hashPassword(password: string, salt?: string) {
  const realSalt = salt ?? crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .pbkdf2Sync(password, realSalt, 100000, 32, "sha256")
    .toString("hex");

  return `${realSalt}:${hash}`;
}

/**
 * Verifies whether a plaintext password matches a stored salted hash.
 * @param password the plaintext password to verify
 * @param stored the stored value formatted as "salt:hash"
 * @returns true if password matches, false otherwise
 * @precondition stored is formatted as "salt:hash"
 */
function verifyPassword(password: string, stored: string) {
  const [salt, storedHashHex] = stored.split(":");
  if (!salt || !storedHashHex) return false;

  const derivedHashHex = crypto
    .pbkdf2Sync(password, salt, 100000, 32, "sha256")
    .toString("hex");

  // Compare as raw bytes (hex decode), constant-time
  return crypto.timingSafeEqual(
    Buffer.from(derivedHashHex, "hex"),
    Buffer.from(storedHashHex, "hex")
  );
}


/* ================= HELPERS ================= */

/**
 * Removes sensitive fields from a user object.
 * @param user the full user object
 * @returns a copy of the user without the passwordHash field
 * @invariant original user object is not modified
 */
function sanitizeUser(user: Person) {
  const { passwordHash, ...safe } = user;
  return safe;
}

/**
 * Clears the user's basket if inactivity exceeds 15 minutes.
 * Updates persistent storage if basket is cleared.
 * @param user the user to check
 */
function clearBasketIfInactive(user: Person) {
  if (user.last_activity === null) return;

  const timePassed = Date.now() - user.last_activity;
  const maxTime = 15 * 60 * 1000; // 15 minutes

  if (timePassed > maxTime) {
    user.basket = [];
    saveUsersToFile();
  }
}

/**
 * Ensures the data directory and user JSON file exist.
 * Creates them if missing.
 */
function ensureDataFileExists() {
  const dir = path.dirname(DATA_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DATA_PATH)) fs.writeFileSync(DATA_PATH, "[]", "utf-8");
}

/**
 * Collects all users stored in the hashtable.
 * @returns an array of all Person objects in the table
 */
function usersFromHashtable(): Person[] {
  const all: Person[] = [];

  for (let i = 0; i < usersTable.arr.length; i++) {
    let bucket = usersTable.arr[i];

    while (bucket !== null) {
      const entry = head(bucket); // Pair<string, Person>
      const user = tail(entry);   // Person
      all.push(user);
      bucket = tail(bucket);
    }
  }

  return all;
}

/**
 * Persists all users from the hashtable to disk.
 */
function saveUsersToFile() {
  ensureDataFileExists();
  const all = usersFromHashtable();
  fs.writeFileSync(DATA_PATH, JSON.stringify(all, null, 2), "utf-8");
}

/**
 * Loads users from disk into the hashtable.
 * Existing table entries may be extended.
 * @precondition DATA_PATH contains valid JSON array of Person
 */
function loadUsersFromFile() {
  ensureDataFileExists();
  const raw = fs.readFileSync(DATA_PATH, "utf-8");
  const users: Person[] = JSON.parse(raw);

  for (const user of users) {
    ch_insert(usersTable, user.username, user);
  }
}

/* ================= AUTH FUNCTIONS ================= */

/**
 * Register a new user.
 * @param useranme unique username
 * @param password plaintext password
 * @returns sanitized user object
 */
export function register(username: string, password: string) {
  if (!username || typeof username !== "string")
    throw new Error("Username is required");

  if (!password || typeof password !== "string")
    throw new Error("Password is required");

  if (password.length < 4)
    throw new Error("Password must be at least 4 characters");

  const existing = ch_lookup(usersTable, username);
  if (existing !== undefined)
    throw new Error("User already exists");

  const newUser: Person = {
    username,
    passwordHash: hashPassword(password),
    basket: [],
    purchases: [],
    isAdmin: false,
    last_activity: null,
  };

  ch_insert(usersTable, username, newUser);
  saveUsersToFile();
  return sanitizeUser(newUser);
}

/**
 * Authenticates a user and creates a session token.
 * @param username the username
 * @param password plaintext password
 * @returns an object containing token: session token, user: sanitized user object
 */
export function login(username: string, password: string) {
  const user = ch_lookup(usersTable, username);

  if (user === undefined)
    throw new Error("User not found");

  if (!verifyPassword(password, user.passwordHash))
    throw new Error("Wrong password");

  clearBasketIfInactive(user);
  user.last_activity = Date.now();

  const token = crypto.randomUUID();
  sessions.set(token, username);

  return { token, user: sanitizeUser(user) };
}

/**
 * Retrieves a user by session token.
 * @param token session token
 * @returns Person if token valid, otherwise undefined
 */
export function getUserByToken(token: string) {
  const username = sessions.get(token);
  if (!username) return undefined;
  return ch_lookup(usersTable, username);
}

/**
 * Retrieves a sanitized user by session token.
 * @param token session token
 * @returns sanitized user if token valid, otherwise undefined
 */
export function getSafeUserByToken(token: string) {
  const user = getUserByToken(token);
  return user ? sanitizeUser(user) : undefined;
}

/* ================= BASKET ================= */

/**
 * Adds an item to the user's basket.
 * If item exists, increases quantity.
 * @param user the user
 * @param itemName name of the item
 * @param amount the quantity to add
 * @returns updated basket
 */
export function add_to_basket(user: Person, itemName: string, amount: number) {
  if (!itemName || amount <= 0)
    throw new Error("Invalid item or amount");

  removeStock(itemName, amount);
    
  try {
    for (let i = 0; i < user.basket.length; i++) {
      if (head(user.basket[i]) === itemName) {
        user.basket[i] = pair(itemName, tail(user.basket[i]) + amount);
        user.last_activity = Date.now();
        saveUsersToFile();
        return user.basket;
      }
    }

    user.basket.push(pair(itemName, amount));
    user.last_activity = Date.now();
    saveUsersToFile();
    return user.basket;
  } catch(Err) {
    addStock(itemName, amount);
    return Err;
  }
}

/**
 * Removes quantity of an item from the basket.
 * Removes item entirely if quantity becomes zero.
 * @param user the user
 * @ itemname name of the item
 * @param amount quantity to remove
 * @returns updated basket
 */
export function remove_from_basket(user: Person, itemName: string, amount: number) {
  if (!itemName || amount <= 0)
    throw new Error("Invalid item or amount");
    

  for (let i = 0; i < user.basket.length; i++) {
    if (head(user.basket[i]) === itemName) {
      const newAmount = tail(user.basket[i]) - amount;

      if (newAmount > 0) {
        user.basket[i] = pair(itemName, newAmount);
      } else if (newAmount === 0) {
        user.basket.splice(i, 1);
      } else {
        throw new Error("Amount exceeds basket quantity");
      }

      addStock(itemName, amount);

      user.last_activity = Date.now();
      saveUsersToFile();
      return user.basket;
    }
  }

  throw new Error("Item not found");
}

/* ================= CHECKOUT ================= */

/**
 * Completes the purchase of all items in the basket.
 * Calculates the total price using current item prices.
 * @param user the user
 * @returns the created Purchase object
 */
export function checkout(user: Person) {
  if (user.basket.length === 0) {
    throw new Error("Basket is empty");
  }

  // Build a quick lookup: item name -> price
  const items = getAllItems();
  const priceByName = new Map<string, number>();
  for (const it of items) {
    priceByName.set(it.name, it.priceSek);
  }

  let total = 0;

  for (const item of user.basket) {
    const name = head(item);
    const qty = tail(item);

    const price = priceByName.get(name);
    if (price === undefined) {
      throw new Error(`Unknown item: ${name}`);
    }

    total += price * qty;
  }

  const purchase: Purchase = {
    items: [...user.basket],
    total_sum: total,
    time: Date.now(),
  };

  user.purchases.push(purchase);
  user.basket = [];
  user.last_activity = Date.now();
  saveUsersToFile();

  return purchase;
}


loadUsersFromFile();