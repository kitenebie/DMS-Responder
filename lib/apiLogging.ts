import type { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

const redact = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      /token|password|secret|authorization|cookie|fcm/i.test(key) ? '[REDACTED]' : redact(item),
    ]),
  );
};

const requestUrl = (config?: InternalAxiosRequestConfig) => {
  const base = config?.baseURL ?? '';
  const path = config?.url ?? '';
  if (/^https?:\/\//i.test(path)) return path;
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
};

export const logApiResponse = (response: AxiosResponse) => {
  console.info('[API Response]', {
    method: response.config.method?.toUpperCase(),
    url: requestUrl(response.config),
    status: response.status,
    data: redact(response.data),
  });
};

export const logApiError = (error: AxiosError) => {
  const response = error.response;
  console.error(response ? '[API Error Response]' : '[API Request Error]', {
    method: error.config?.method?.toUpperCase(),
    url: requestUrl(error.config),
    status: response?.status,
    data: response ? redact(response.data) : undefined,
    message: response ? undefined : error.message,
  });
};
