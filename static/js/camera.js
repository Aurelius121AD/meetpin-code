/** Live camera for chat photos. There is no gallery upload on purpose. */
import { $, showToast } from "./room-state.js?v=22";
import { isSafePhotoUrl } from "./sanitize.js?v=22";

const MAX_SIDE = 960;
let stream = null;
let facing = "environment";

function stopStream() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

async function startStream() {
  stopStream();
  const next = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  // Closed while the browser was still asking: do not leave the camera on
  if ($("cameraModal").classList.contains("hidden")) return next.getTracks().forEach((t) => t.stop());
  stream = next;
  $("cameraPreview").srcObject = stream;
}

async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) return showToast("This browser cannot open the camera here.");
  $("cameraModal").classList.remove("hidden");
  try {
    await startStream();
  } catch {
    closeCamera();
    showToast("Allow the camera in your browser to take a photo.");
  }
}

export function closeCamera() {
  stopStream();
  $("cameraPreview").srcObject = null;
  $("cameraModal").classList.add("hidden");
}

async function flipCamera() {
  facing = facing === "environment" ? "user" : "environment";
  try {
    await startStream();
  } catch {
    showToast("Could not switch camera.");
  }
}

function takePhoto() {
  const video = $("cameraPreview");
  if (!video.videoWidth) {
    showToast("The camera is still starting.");
    return null;
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.75);
  if (isSafePhotoUrl(url)) return url;
  showToast("That photo is too large to send.");
  return null;
}

export function bindCamera(onPhoto) {
  $("photoBtn").addEventListener("click", openCamera);
  $("closeCameraBtn").addEventListener("click", closeCamera);
  $("flipCameraBtn").addEventListener("click", flipCamera);
  $("snapPhotoBtn").addEventListener("click", () => {
    const url = takePhoto();
    if (!url) return;
    closeCamera();
    onPhoto(url);
  });
}
