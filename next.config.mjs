/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "export",
  images: { unoptimized: true },
  outputFileTracingExcludes: {
    "/*": ["./database/**/*", "./node_modules/xlsx/**/*"]
  }
};

export default nextConfig;
