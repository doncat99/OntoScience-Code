const PREFIX = "model-bank:";

/** Default keeps its native model identity; other channels have a lossless qualified identity. */
export function t3ModelIdentity(bindingId: string, modelId: string): string {
  if (!bindingId || !modelId || modelId.startsWith(PREFIX))
    throw new Error("Invalid Model Bank selection.");
  return bindingId === "default"
    ? modelId
    : `${PREFIX}${encodeURIComponent(bindingId)}:${encodeURIComponent(modelId)}`;
}

export function t3ModelTarget(selection: string): { bindingId: string; modelId: string } {
  if (!selection) throw new Error("Invalid Model Bank selection.");
  if (!selection.startsWith(PREFIX)) return { bindingId: "default", modelId: selection };
  const parts = selection.slice(PREFIX.length).split(":");
  if (parts.length !== 2) throw new Error("Invalid Model Bank selection.");
  const bindingId = decodeURIComponent(parts[0]!);
  const modelId = decodeURIComponent(parts[1]!);
  if (bindingId === "default" || t3ModelIdentity(bindingId, modelId) !== selection)
    throw new Error("Invalid Model Bank selection.");
  return { bindingId, modelId };
}
