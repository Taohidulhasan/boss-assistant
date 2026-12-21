// A pretend sales dashboard for testing the Sage connection without the office network.
import http from "node:http";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const customers = [{ account_ref: "TULU01", name: "Tulu Food Store", email: "tulu@example.com", phone: "0870000000" }, { account_ref: "RAH002", name: "Rahim Cash & Carry" }];
const orders = [
  { so_number: 5012, date: "2026-12-10", account_ref: "TULU01", customer_name: "Tulu Food Store", total: 820.5, outstanding: 820.5 },
  { so_number: 4990, date: "2026-11-28", account_ref: "TULU01", customer_name: "Tulu Food Store", total: 400, outstanding: 0 },
];
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (req.method === "POST" && u.pathname === "/login") { res.writeHead(303, { "Set-Cookie": "session=ok; Path=/", Location: "/" }); return res.end(); }
  if (!(req.headers.cookie || "").includes("session=ok")) { res.writeHead(303, { Location: "/login?next=" + u.pathname }); return res.end(); }
  const json = (d) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(d)); };
  if (u.pathname === "/invoices/customers") { const q = (u.searchParams.get("q") || "").toLowerCase(); return json(customers.filter((c) => q.split(/\s+/).every((w) => c.name.toLowerCase().includes(w) || c.account_ref.toLowerCase().includes(w)))); }
  if (u.pathname === "/invoices/data") return json({ rows: orders.filter((o) => o.account_ref === u.searchParams.get("q")) });
  if (/^\/invoices\/\d+\/whatsapp\/pdf$/.test(u.pathname) || /^\/statements\/\w+\/pdf$/.test(u.pathname)) { res.writeHead(200, { "Content-Type": "application/pdf" }); return res.end(PDF); }
  res.writeHead(404); res.end();
}).listen(8765, () => console.log("mock dashboard on 8765"));
