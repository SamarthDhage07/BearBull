import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["mysql2", "hash-wasm"],
  outputFileTracingRoot: path.resolve(__dirname),
};

export default nextConfig;
