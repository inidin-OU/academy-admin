/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // On the server nginx sends /api to the console's API; in development this does.
  async rewrites() {
    return process.env.NODE_ENV === "production"
      ? []
      : [{ source: "/api/:path*", destination: `${process.env.ADMIN_API_URL ?? "http://127.0.0.1:4100"}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // The console is never framed, sends no referrer and uses no device features.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
