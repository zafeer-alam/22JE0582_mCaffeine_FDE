import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["tesseract.js", "@napi-rs/canvas", "unpdf"],
};

export default nextConfig;
