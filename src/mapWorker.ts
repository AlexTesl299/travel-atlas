import { setWorkerUrl } from "maplibre-gl";
import workerCode from "virtual:maplibre-worker";

let activeWorkerUrl: string | null = null;

/**
 * Регистрирует встроенный (inline) Web Worker MapLibre через Blob URL,
 * чтобы карта работала внутри Electron/Obsidian без внешнего HTTP-пути.
 */
export function initMapLibreWorker(): void {
	if (activeWorkerUrl) {
		return;
	}

	const blob = new Blob([workerCode], { type: "text/javascript" });
	activeWorkerUrl = URL.createObjectURL(blob);
	setWorkerUrl(activeWorkerUrl);
}

/**
 * Освобождает созданный Blob URL воркера при выгрузке плагина.
 */
export function disposeMapLibreWorker(): void {
	setWorkerUrl("");
	if (activeWorkerUrl) {
		URL.revokeObjectURL(activeWorkerUrl);
		activeWorkerUrl = null;
	}
}
