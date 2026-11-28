// Build config.
//   web/app.jsx        -> web/app.js        StrataFlow manager demo (Vercel)
//   oc-portal/src/app.jsx -> website/oc/app.js  Self-managed OC portal (Cloudflare Pages)
// Vercel runs `npm run build`; website/deploy.sh runs it before uploading.
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const dev = watch || process.env.NODE_ENV === "development";

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  format: "iife",
  target: ["es2019"],
  minify: !dev,
  sourcemap: dev,
  logLevel: "info",
  // Must be a real string. Passing it unquoted would substitute the bare
  // identifier `production`, which throws a ReferenceError inside React.
  define: {
    "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"),
  },
  loader: { ".jsx": "jsx" },
};

const targets = [
  { ...common, entryPoints: ["web/app.jsx"], outfile: "web/app.js" },
  { ...common, entryPoints: ["oc-portal/src/app.jsx"], outfile: "website/oc/app.js" },
];

if (watch) {
  for (const t of targets) {
    const ctx = await context(t);
    await ctx.watch();
  }
  console.log("watching web/app.jsx and oc-portal/src ...");
} else {
  await Promise.all(targets.map((t) => build(t)));
}
