import { Router, type Request, type Response } from "express";
import {
  register,
  login,
  getSafeUserByToken,
  getUserByToken,
  add_to_basket,
  remove_from_basket,
  checkout,
  type Person,
} from "../store/users";

export const usersRouter = Router();

/* ================= HELPERS ================= */

/**
 * Extracts a Bearer token from the Authorization header.
 * @param req Express request
 * @returns token string if header is formatted as "Bearer <token>", otherwise empty string
 * @precondition authorization header may be missing or any string
 * @invariant does not mutate req
 * @algorithm Uses the standard "Bearer" Authorization header convention (RFC 6750 style pattern).
 */
function getBearerToken(req: Request): string {
  const authHeader = req.header("authorization") ?? "";
  return authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length)
    : "";
}

/**
 * Retrieves the logged-in user from an Authorization Bearer token.
 * If the token is missing/invalid, responds with 401 and returns undefined.
 * @param req Express request
 * @param res Express response
 * @returns authenticated Person if authorized, otherwise undefined
 * @precondition token is provided via "Authorization: Bearer <token>" header
 * @invariant on unauthorized access, sends exactly one 401 JSON response and does not throw
 * @algorithm Standard Express middleware-like guard pattern (manual gatekeeper function).
 */
function requireUser(req: Request, res: Response): Person | undefined {
  const token = getBearerToken(req);
  const user = token ? getUserByToken(token) : undefined;

  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return undefined;
  }

  return user;
}

/**
 * Normalizes basket mutation input values from req.body.
 * @param rawItemName untrusted item name value
 * @param rawAmount untrusted amount value
 * @returns normalized { itemName, amount } suitable for store functions
 * @precondition raw values may be any type (including undefined/null)
 * @invariant always returns strings/numbers (may become "undefined" or NaN if caller passes bad input)
 * @algorithm Uses JS built-in coercion (String/Number), a common API input normalization pattern.
 */
function normalizeBasketInput(rawItemName: unknown, rawAmount: unknown): {
  itemName: string;
  amount: number;
} {
  return { itemName: String(rawItemName), amount: Number(rawAmount) };
}

/* ================= AUTH ROUTES ================= */

/**
 * POST /register
 * Registers a new user.
 * @param req.body.username desired username
 * @param req.body.password plaintext password
 * @returns JSON { message: string, user: sanitized user }
 * @precondition req.body is an object containing username/password fields
 * @invariant does not create a session token (registration only)
 * @algorithm Delegates validation + hashing logic to store layer (register()).
 */
usersRouter.post("/register", (req, res) => {
  try {
    const { username, password } = req.body ?? {};
    const user = register(username, password);
    res.json({ message: "User registered", user });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Unknown error",
    });
  }
});

/**
 * POST /login
 * Authenticates a user and returns a session token.
 * @param req.body.username username
 * @param req.body.password plaintext password
 * @returns JSON { message: string, token: string, user: sanitized user }
 * @precondition req.body is an object containing username/password fields
 * @invariant on success, returns a token that must be provided as Bearer token for protected routes
 * @algorithm Delegates authentication + session creation to store layer (login()).
 */
usersRouter.post("/login", (req, res) => {
  try {
    const { username, password } = req.body ?? {};
    const result = login(username, password);

    res.json({
      message: "Logged in",
      token: result.token,
      user: result.user,
    });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : "Login failed",
    });
  }
});

/**
 * GET /me
 * Returns the currently authenticated user (sanitized).
 * @param req Authorization header "Bearer <token>"
 * @returns JSON { user: sanitized user }
 * @precondition token is provided via "Authorization: Bearer <token>" header
 * @invariant never returns passwordHash (sanitized in store layer)
 * @algorithm Uses token lookup pattern; this route is commonly used as an auth test endpoint.
 */
usersRouter.get("/me", (req, res) => {
  const token = getBearerToken(req);
  const user = token ? getSafeUserByToken(token) : undefined;

  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.json({ user });
});

/* ================= BASKET ROUTES ================= */

/**
 * GET /basket
 * Returns the authenticated user's current basket.
 * @param req Authorization header "Bearer <token>"
 * @returns JSON { basket: FoodItem[] }
 * @precondition token is provided via "Authorization: Bearer <token>" header
 * @invariant does not modify basket contents
 * @algorithm Standard protected resource pattern using a guard (requireUser()).
 */
usersRouter.get("/basket", (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;

  res.json({ basket: user.basket });
});

/**
 * POST /basket/add
 * Adds an item quantity to the authenticated user's basket.
 * @param req Authorization header "Bearer <token>"
 * @param req.body.itemName item name
 * @param req.body.amount quantity to add
 * @returns JSON { basket: FoodItem[] } updated basket
 * @precondition token is provided via "Authorization: Bearer <token>" header
 * @precondition req.body contains itemName/amount fields (untrusted input tolerated via coercion)
 * @invariant on success, basket is persisted by store layer
 * @algorithm Delegates merge/update logic (increment quantity if exists) to store layer.
 */
usersRouter.post("/basket/add", (req, res) => {
  try {
    const user = requireUser(req, res);
    if (!user) return;

    const { itemName, amount } = req.body ?? {};
    const normalized = normalizeBasketInput(itemName, amount);

    const basket = add_to_basket(user, normalized.itemName, normalized.amount);
    res.json({ basket });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Failed to add to basket",
    });
  }
});

/**
 * POST /basket/remove
 * Removes an item quantity from the authenticated user's basket.
 * @param req Authorization header "Bearer <token>"
 * @param req.body.itemName item name
 * @param req.body.amount quantity to remove
 * @returns JSON { basket: FoodItem[] } updated basket
 * @precondition token is provided via "Authorization: Bearer <token>" header
 * @precondition req.body contains itemName/amount fields (untrusted input tolerated via coercion)
 * @invariant on success, basket is persisted by store layer
 * @algorithm Delegates decrement/remove logic (and underflow checks) to store layer.
 */
usersRouter.post("/basket/remove", (req, res) => {
  try {
    const user = requireUser(req, res);
    if (!user) return;

    const { itemName, amount } = req.body ?? {};
    const normalized = normalizeBasketInput(itemName, amount);

    const basket = remove_from_basket(user, normalized.itemName, normalized.amount);
    res.json({ basket });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Failed to remove from basket",
    });
  }
});

/* ================= CHECKOUT ROUTES ================= */

/**
 * POST /checkout
 * Completes purchase for all items in the authenticated user's basket.
 * @param req Authorization header "Bearer <token>"
 * @returns JSON { purchase: Purchase }
 * @precondition token is provided via "Authorization: Bearer <token>" header
 * @precondition basket is not empty (enforced by store layer)
 * @invariant on success, basket is emptied and purchase history is appended (store layer responsibility)
 * @algorithm Delegates price calculation + purchase creation to store layer.
 */
usersRouter.post("/checkout", (req, res) => {
  try {
    const user = requireUser(req, res);
    if (!user) return;

    const purchase = checkout(user);
    res.json({ purchase });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Checkout failed",
    });
  }
});