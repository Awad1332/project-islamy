/** @type {import('next').NextConfig} */
const nextConfig = {
  // Docker builds a self-contained server; `npm start` uses the regular one.
  output: process.env.BUILD_STANDALONE === 'true' ? 'standalone' : undefined,
  poweredByHeader: false,
  serverExternalPackages: ['@prisma/client', 'bcryptjs'],
};
export default nextConfig;
