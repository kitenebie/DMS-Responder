import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApiBaseUrl, ip } from './domain';
import { ReportForm } from '@/types';
import { logApiError, logApiResponse } from '../../lib/apiLogging';

const api = axios.create({
  baseURL: ip,
  withCredentials: true,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
});

type SessionCsrf = { baseURL: string; header: 'X-CSRF-TOKEN' | 'X-XSRF-TOKEN'; token: string };
let sessionCsrf: SessionCsrf | undefined;
const isTeamWrite = (method?: string, url?: string) =>
  (method === 'put' && url === '/responder/team') ||
  (method === 'post' && /^\/responder\/team\/performance\/\d+\/estimate$/.test(url ?? ''));

// Laravel accepts the plain session token and encrypted XSRF cookie under different headers.
function readCsrf(baseURL: string, response: import('axios').AxiosResponse): SessionCsrf | undefined {
  const token = response.data?.csrf_token;
  if (typeof token === 'string' && token) return { baseURL, header: 'X-CSRF-TOKEN', token };
  // Android may combine multiple Set-Cookie headers, including commas in Expires.
  const cookies = response.headers?.['set-cookie'];
  const encoded = String(cookies ?? '').match(/(?:^|,)\s*XSRF-TOKEN=([^;,\s]+)/)?.[1];
  if (encoded) {
    try {
      return { baseURL, header: 'X-XSRF-TOKEN', token: decodeURIComponent(encoded) };
    } catch { return undefined; }
  }
}

async function teamToken(baseURL: string) {
  if (sessionCsrf?.baseURL === baseURL) return sessionCsrf;
  const response = await axios.get('/responder/realtime', {
    baseURL, withCredentials: true, timeout: 10000, headers: { Accept: 'application/json' },
  });
  sessionCsrf = readCsrf(baseURL, response);
  if (!sessionCsrf) throw new Error('DMS did not return a session token.');
  return sessionCsrf;
}

// Request interceptor to add authentication token
api.interceptors.request.use(
  async (config) => {
    const baseURL = await getApiBaseUrl();
    if ((config.headers.has('X-CSRF-TOKEN') || config.headers.has('X-XSRF-TOKEN')) && config.baseURL !== baseURL) {
      throw new Error('Responder server changed. Retry the request.');
    }
    config.baseURL = baseURL;
    if (isTeamWrite(config.method, config.url)) {
      const csrf = await teamToken(baseURL);
      config.headers.delete('X-CSRF-TOKEN');
      config.headers.delete('X-XSRF-TOKEN');
      config.headers.set(csrf.header, csrf.token);
    }
    if (config.url?.startsWith('/responder/report/')) {
      console.info(`[API] ${config.method?.toUpperCase()} ${config.baseURL}${config.url}`);
    }
    try {
      const userData = await AsyncStorage.getItem('user');
      if (userData) {
        const parsedUserData = JSON.parse(userData);
        const token = parsedUserData.token || parsedUserData.access_token;
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      }
    } catch (error) {
      console.log('Error adding auth token to request:', error);
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor to handle 401 errors
api.interceptors.response.use(
  (response) => {
    if (response.config.url === '/responder/realtime' && response.config.baseURL) {
      sessionCsrf = readCsrf(response.config.baseURL, response);
    } else if (response.config.url?.startsWith('/auth/')) {
      sessionCsrf = undefined;
    }
    logApiResponse(response);
    return response;
  },
  (error) => {
    const config = error.config;
    if (error.response?.status === 419 && config && isTeamWrite(config.method, config.url)) {
      sessionCsrf = undefined;
      if (!config.teamCsrfRetried) {
        config.teamCsrfRetried = true;
        return api.request(config);
      }
    }
    logApiError(error);
    // Don't automatically clear data on 401, let the component handle it
    return Promise.reject(error);
  }
);

export { api };

// Submit report form to API
export const submitReportForm = async (reportForm: ReportForm, photoUri?: string | null, incidentId?: string): Promise<boolean> => {
  try {
    const formData = new FormData();
    
    // Add form fields
    formData.append('actions_taken', reportForm.actionsTaken);
    formData.append('time_arrived', reportForm.timeArrived);
    formData.append('time_completed', reportForm.timeCompleted);
    formData.append('additional_notes', reportForm.additionalNotes);
    
    if (incidentId) {
      formData.append('incident_id', incidentId);
    }
    
    // Add photo if available
    if (photoUri) {
      const filename = photoUri.split('/').pop();
      const match = /\.(\w+)$/.exec(filename || '');
      const type = match ? `image/${match[1]}` : 'image/jpeg';
      
      formData.append('photo', {
        uri: photoUri,
        name: filename || 'photo.jpg',
        type,
      } as any);
    }
    
    const response = await api.post('/responder/report/form/submit', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    
    return response.status === 200 || response.status === 201;
  } catch (error: any) {
    console.error('Error submitting report form:', error.response?.data || error.message);
    throw error;
  }
};
