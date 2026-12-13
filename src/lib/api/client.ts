import axios, { AxiosRequestConfig, AxiosResponse } from "axios";
import { getApiBaseUrl } from "./config";

export class ApiError extends Error {
  status?: number;
  response?: { status?: number; data?: unknown };

  constructor(message: string, status?: number, data?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.response = status !== undefined ? { status, data } : undefined;
  }
}

export const apiClient = axios.create({
  timeout: 30_000,
  headers: {
    "Content-Type": "application/json",
  },
  withCredentials: true,
});

apiClient.interceptors.request.use((config) => {
  const base = getApiBaseUrl();
  if (base && !config.baseURL) {
    config.baseURL = base;
  }
  return config;
});

export async function apiRequest<T>(
  config: AxiosRequestConfig,
  errorMessage = "Request failed"
): Promise<T> {
  try {
    const res: AxiosResponse<T> = await apiClient(config);
    return res.data;
  } catch (err: unknown) {
    if (axios.isAxiosError(err)) {
      const data = err.response?.data as { error?: string; message?: string } | undefined;
      throw new ApiError(
        data?.error || data?.message || err.message || errorMessage,
        err.response?.status,
        err.response?.data
      );
    }
    const msg = err instanceof Error ? err.message : errorMessage;
    throw new ApiError(msg);
  }
}
