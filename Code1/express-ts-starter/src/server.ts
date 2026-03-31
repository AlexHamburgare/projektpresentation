import express from "express";
import cors from "cors";
import { usersRouter } from "./routes/users";
import path from "path";
import os, { networkInterfaces } from "os"

import { healthRouter } from "./routes/health";
import { itemsRouter } from "./routes/items";

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

// Routes
app.use("/api/health", healthRouter);
app.use("/api/items", itemsRouter);
app.use("/api/users", usersRouter);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

function getIPv4(): string | null{
  const interfaces = networkInterfaces();
  for (const name in interfaces){
    const networkInterface = interfaces[name];
    if (!networkInterface) continue;
    for (const net of networkInterface) {
      if (net.family === "IPv4" && !net.internal){
        return net.address;
      }
    }
  }
  return null;
}


app.listen(PORT, () => {
  const ip = getIPv4();
  // eslint-disable-next-line no-console
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Try from another device: http://${ip ?? "LAN not found"}:${PORT}`)
});
