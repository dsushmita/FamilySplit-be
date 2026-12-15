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
const allowedOrigins = (process.env.FRONTEND_URL ?? "http://localhost:5173")
  .split(",")
  .map((url) => url.trim().replace(/\/$/, "")); // remove spaces and a trailing "/"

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
