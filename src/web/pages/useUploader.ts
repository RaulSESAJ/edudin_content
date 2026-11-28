import { useCallback, useState } from "react";
import { api } from "../api";

/**
 * Logica de subida de portada y recursos para la pantalla de alta.
 * Mantiene separado el estado de subida del componente de presentacion.
 */
export function useUploader() {
  const [coverAssetId, setCoverAssetId] = useState<string | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);

  const [resourceIds, setResourceIds] = useState<string[]>([]);
  const [resourceNames, setResourceNames] = useState<string[]>([]);
  const [resourcesBusy, setResourcesBusy] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const uploadCover = useCallback(async (file: File) => {
    setCoverPreview(URL.createObjectURL(file));
    setCoverBusy(true);
    setError(null);
    try {
      const asset = await api.upload(file);
      setCoverAssetId(asset.id);
    } catch (err) {
      setCoverAssetId(null);
      setError(err instanceof Error ? err.message : "Error al subir portada");
    } finally {
      setCoverBusy(false);
    }
  }, []);

  const uploadResources = useCallback(async (files: FileList) => {
    setResourcesBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const asset = await api.upload(file);
        setResourceIds((prev) => [...prev, asset.id]);
        setResourceNames((prev) => [...prev, file.name]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al subir recursos");
    } finally {
      setResourcesBusy(false);
    }
  }, []);

  const addExternal = useCallback(
    async (url: string, kind: string, label: string) => {
      setError(null);
      try {
        const asset = await api.registerExternal(url, kind, label);
        setResourceIds((prev) => [...prev, asset.id]);
        setResourceNames((prev) => [...prev, url]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error al registrar URL");
        throw err;
      }
    },
    [],
  );

  return {
    coverAssetId,
    coverPreview,
    coverBusy,
    uploadCover,
    resourceIds,
    resourceNames,
    resourcesBusy,
    uploadResources,
    addExternal,
    error,
    setError,
  };
}
