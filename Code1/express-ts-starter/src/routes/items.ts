import { Router, type Request, type Response } from "express";
import {
  searchItems,
  getAllItems,
  addItem,
  updateItem,
  deleteItem,
  getItemById,
} from "../store/items";

export const itemsRouter = Router();

/* ================= HELPERS ================= */

/**
 * Extracts the optional search query (?q=...) from the request.
 * @param req Express request
 * @returns trimmed query string, or empty string if missing/invalid
 * @precondition req.query.q may be missing or any type
 * @invariant does not mutate req
 * @algorithm Uses common Express query parsing + runtime type narrowing pattern.
 */
function getSearchQuery(req: Request): string {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  return q.trim();
}

/**
 * Selects items based on an optional search query.
 * If query is empty, returns all items.
 * @param q search query (trimmed)
 * @returns matching items list
 * @precondition q is a string (may be empty)
 * @invariant does not mutate stored items (read-only operation)
 * @algorithm Standard conditional "search vs list all" routing behavior.
 */
function listOrSearch(q: string) {
  return q ? searchItems(q) : getAllItems();
}

/* ================= ROUTES ================= */

/**
 * GET /
 * Lists all items or searches items by query string.
 * Query param:
 * - q (optional): search term
 * @param req.query.q optional search term
 * @returns JSON { query: string, count: number, results: Item[] }
 * @precondition query parameter may be missing or any type
 * @invariant response count equals results.length
 * @algorithm Uses a simple branch: if q non-empty => searchItems(q), else => getAllItems().
 */
itemsRouter.get("/", (req, res) => {
  const q = getSearchQuery(req);
  const results = listOrSearch(q);
  res.json({ query: q, count: results.length, results });
});

/**
 * GET /:id
 * Retrieves a single item by id.
 * @param req.params.id item id
 * @returns the item JSON if found
 * @throws responds 404 with { error } if item does not exist
 * @precondition id is provided as a route param
 * @invariant does not mutate stored items (read-only operation)
 * @algorithm Standard REST "get by id" handler with existence check.
 */
itemsRouter.get("/:id", (req, res) => {
  const item = getItemById(req.params.id);

  if (!item) {
    res.status(404).json({ error: "Item not found" });
    return;
  }

  res.json(item);
});

/**
 * POST /
 * Creates a new item.
 * Body:
 * - name: string
 * - priceSek: number
 * - tags?: string[]
 * - id?: string (optional custom id)
 * @param req.body item creation payload
 * @returns created item JSON
 * @throws responds 400 with { error } if validation/storage fails
 * @precondition req.body is an object (may be missing fields; store layer validates)
 * @invariant on success, response status is 201
 * @algorithm Delegates validation + persistence to store layer (addItem()).
 */
itemsRouter.post("/", async (req, res) => {
  try {
    const { id, name, stock, priceSek, tags } = req.body ?? {};
    const created = await addItem({ id, name, stock,  priceSek, tags });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Failed to add item",
    });
  }
});

/**
 * PUT /:id
 * Updates an existing item by applying a partial patch.
 * Body may include:
 * - name?: string
 * - priceSek?: number
 * - tags?: string[]
 * @param req.params.id item id
 * @param req.body patch object
 * @returns updated item JSON
 * @throws responds 404 with { error } if item does not exist
 * @throws responds 400 with { error } for other validation/storage failures
 * @precondition req.body is an object containing only fields intended to be updated
 * @invariant does not create new items; only updates an existing item
 * @algorithm Uses store-layer exception messaging ("Item not found") to map to HTTP status.
 */
itemsRouter.put("/:id", async (req, res) => {
  try {
    const patch = req.body ?? {};
    const updated = await updateItem(req.params.id, patch);
    res.json(updated);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update item";
    res.status(msg === "Item not found" ? 404 : 400).json({ error: msg });
  }
});

/**
 * DELETE /:id
 * Deletes an item by id.
 * @param req.params.id item id
 * @returns deletion result JSON (as returned by store layer)
 * @throws responds 404 with { error } if item does not exist
 * @throws responds 400 with { error } for other failures
 * @precondition id is provided as a route param
 * @invariant after success, the item is no longer retrievable by id
 * @algorithm Uses store-layer exception messaging ("Item not found") to map to HTTP status.
 */
itemsRouter.delete("/:id", async (req, res) => {
  try {
    const result = await deleteItem(req.params.id);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to delete item";
    res.status(msg === "Item not found" ? 404 : 400).json({ error: msg });
  }
});