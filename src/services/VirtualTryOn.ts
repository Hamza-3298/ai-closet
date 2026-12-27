import * as FileSystem from "expo-file-system/legacy";
import jwt from "expo-jwt";

const API_BASE_URL = "https://api.klingai.com";
const ACCESS_KEY = process.env.EXPO_PUBLIC_KWAI_ACCESS_KEY;
const SECRET_KEY = process.env.EXPO_PUBLIC_KWAI_SECRET_KEY;

const POLL_INTERVAL = 1000;
const MAX_RETRIES = 60;

export type TryOnRequest = {
  outfitImageUri: string;
  userPhotoUri: string;
};

export type TryOnResponse = {
  resultImageUri: string;
  isPreviewFallback?: boolean;
};

type TaskStatus = "submitted" | "processing" | "succeed" | "failed";

type CreateTaskResponse = {
  code: number;
  message: string;
  request_id: string;
  data: {
    task_id: string;
    task_status: TaskStatus;
    created_at: number;
    updated_at: number;
  };
};

type QueryTaskResponse = {
  code: number;
  message: string;
  request_id: string;
  data: {
    task_id: string;
    task_status: TaskStatus;
    task_status_msg: string;
    created_at: number;
    updated_at: number;
    task_result?: {
      images: Array<{
        index: number;
        url: string;
      }>;
    };
  };
};

export const isCloudVtonConfigured = (): boolean => Boolean(ACCESS_KEY && SECRET_KEY);

const generateToken = (): string => {
  if (!SECRET_KEY) throw new Error("SECRET_KEY is not defined");
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: ACCESS_KEY,
    exp: now + 1800,
    nbf: now - 5,
  };
  return jwt.encode(payload, SECRET_KEY);
};

const imageToBase64 = async (uri: string): Promise<string> => {
  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return base64;
};

const createTask = async (humanImageBase64: string, clothImageBase64: string): Promise<string> => {
  const token = generateToken();
  const response = await fetch(`${API_BASE_URL}/v1/images/kolors-virtual-try-on`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      model_name: "kolors-virtual-try-on-v1",
      human_image: humanImageBase64,
      cloth_image: clothImageBase64,
    }),
  });
  const data: CreateTaskResponse = await response.json();
  if (data.code !== 0) {
    throw new Error(data.message || "Failed to create task");
  }
  return data.data.task_id;
};

const queryTask = async (taskId: string): Promise<QueryTaskResponse> => {
  const token = generateToken();
  const response = await fetch(`${API_BASE_URL}/v1/images/kolors-virtual-try-on/${taskId}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  const data: QueryTaskResponse = await response.json();
  if (data.code !== 0) {
    throw new Error(data.message || "Failed to query task");
  }
  return data;
};

const pollTaskCompletion = async (taskId: string): Promise<string> => {
  let retries = 0;
  while (retries < MAX_RETRIES) {
    const taskData = await queryTask(taskId);
    const status = taskData.data.task_status;
    if (status === "succeed") {
      if (taskData.data.task_result?.images[0]?.url) {
        return taskData.data.task_result.images[0].url;
      }
      throw new Error("No result image found");
    }
    if (status === "failed") {
      throw new Error(taskData.data.task_status_msg || "Virtual try-on failed");
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL));
    retries++;
  }
  throw new Error("Timeout waiting for virtual try-on result");
};

export const virtualTryOn = async (request: TryOnRequest): Promise<TryOnResponse> => {
  // Graceful studio preview mode when Kwai Kolors API keys are not configured
  if (!isCloudVtonConfigured()) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return {
      resultImageUri: request.userPhotoUri,
      isPreviewFallback: true,
    };
  }

  const [humanImageBase64, clothImageBase64] = await Promise.all([
    imageToBase64(request.userPhotoUri),
    imageToBase64(request.outfitImageUri),
  ]);

  const taskId = await createTask(humanImageBase64, clothImageBase64);
  const resultUrl = await pollTaskCompletion(taskId);
  const localUri = `${FileSystem.cacheDirectory}try-on-${taskId}.jpg`;
  await FileSystem.downloadAsync(resultUrl, localUri);

  return {
    resultImageUri: localUri,
    isPreviewFallback: false,
  };
};
