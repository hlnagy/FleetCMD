// Centralized API Base URL helper for FleetCMD
// Calls the backend directly in production to avoid double Vercel Fast Origin Transfer
// through the Next.js /api/backend rewrite proxy (which remains available as fallback).
const PROD_BACKEND_URL = (
  process.env.NEXT_PUBLIC_BACKEND_URL || 'https://fleet-cmd-fson.vercel.app'
).replace(/\/+$/, '');

export const API_BASE_URL =
  typeof window !== 'undefined'
    ? window.location.hostname !== 'localhost' && !window.location.hostname.includes('127.0.0.1')
      ? PROD_BACKEND_URL
      : 'http://localhost:3001'
    : process.env.NODE_ENV === 'production'
      ? PROD_BACKEND_URL
      : 'http://localhost:3001';
