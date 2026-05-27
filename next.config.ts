import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lionsoft.ia.br",
        pathname: "/assets/uploads/uploads/**",
      },
      {
        protocol: "https",
        hostname: "lionsoftuploads.vercel.app",
        pathname: "/uploads/**",
      },
    ],
  },
};

export default nextConfig;
