// Shared client/server types.
export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  parents?: string[];
  thumbnailLink?: string;
  webViewLink?: string;
  imageMediaMetadata?: { width?: number; height?: number };
  videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string };
  lastModifyingUser?: { displayName?: string; emailAddress?: string };
};

export const FOLDER_MIME = "application/vnd.google-apps.folder";
