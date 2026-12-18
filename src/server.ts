import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.routes";
import protectedRoutes from "./routes/protected.routes";
import groupRoutes from "./routes/group.routes";
import expenseRoutes, { expenseListRouter } from "./routes/expense.routes";


const app = express();

// Render (and most hosts) tell us which port to use through PORT.
// On my laptop PORT is not set, so we use 3001.
const PORT = Number(process.env.PORT) || 3001;

// Which websites may call this API (CORS).
// FRONTEND_URL can hold one or more URLs separated by commas, e.g.
//   FRONTEND_URL=https://familysplit.vercel.app,http://localhost:5173
//
// A "*" matches one part of a web address (letters, numbers, "-"), so one entry
// allows every Vercel deploy of this project, whose random code changes on each push:
//   https://family-split-*-dsushmitas-projects.vercel.app
//   matches https://family-split-ga9qpm4lc-dsushmitas-projects.vercel.app
// It can't match a "." or "/", so other people's websites can never match.

// Make special regex characters like "." literal ("." would otherwise mean "any character")
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const allowedOrigins = (process.env.FRONTEND_URL ?? "http://localhost:5173")
  .split(",")
  .map((url) => url.trim().replace(/\/$/, "")) // remove spaces and a trailing "/"
  .filter((url) => url !== "")
  .map((url) =>
    url.includes("*")
      ? // "https://a-*-b.vercel.app" -> /^https:\/\/a-[a-z0-9-]+-b\.vercel\.app$/
        new RegExp(`^${url.split("*").map(escapeRegex).join("[a-z0-9-]+")}$`)
      : url
  );

app.use(cors({ origin: allowedOrigins }));

// Simple check that the server is running: GET /api/health -> { status: "ok" }
// Render uses it to know the deploy worked.
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use(express.json());
app.use("/api", protectedRoutes);


//after declaring service where db functions works and declaring controller where request things works,
// and after creating routes to defined path
//we finally call in the server page ,, the entry page ,, where we have created express server
app.use("/api/auth", authRoutes);

// Register the Group API.
app.use("/api/groups", groupRoutes);

//for expense
app.use("/api/groups", expenseRoutes);
app.use("/api/expenses", expenseListRouter);



// Start backend server
app.listen(PORT, () => { 
  console.log(`Server running on port ${PORT}`);
});
