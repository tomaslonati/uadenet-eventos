import type { NextConfig } from "next";

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000"
).replace(/\/+$/, "");

const nextConfig: NextConfig = {
  transpilePackages: ["@repo/contracts", "@repo/env"],
  // El Gateway de CORE puede estar apuntando a este dominio en lugar de al de la API:
  // todo lo que llegue a /api/v1/* se reenvía a la API, con sus headers (Authorization incluido).
  rewrites() {
    return [
      { source: "/api/v1/:path*", destination: `${API_URL}/api/v1/:path*` },
    ];
  },
};

export default nextConfig;
