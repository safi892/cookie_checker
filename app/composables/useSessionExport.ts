/**
 * Composable for exporting validated sessions directly as real folders and files (no ZIP).
 *
 * In Tauri desktop mode:
 *   Opens native folder dialog via @tauri-apps/plugin-dialog to select a destination,
 *   then writes the entire hierarchy of files and folders directly to disk.
 *
 * In Web Browser mode:
 *   Uses the File System Access API (showDirectoryPicker) to write files directly into
 *   a real local folder selected by the user.
 *   Falls back to local server export directory if showDirectoryPicker is unavailable.
 */

export function useSessionExport() {
  const exporting = ref(false)
  const exportError = ref<string | null>(null)
  const exportSuccess = ref<string | null>(null)

  function isTauriEnvironment(): boolean {
    return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  }

  /**
   * Write files hierarchy into a browser FileSystemDirectoryHandle.
   */
  async function writeToDirectoryHandle(
    rootHandle: any,
    files: Array<{ path: string; content: string }>,
    exportName: string,
  ): Promise<number> {
    const targetDir = await rootHandle.getDirectoryHandle(exportName, { create: true })
    let written = 0

    for (const file of files) {
      const rel = file.path.startsWith(`${exportName}/`)
        ? file.path.slice(exportName.length + 1)
        : file.path
      const parts = rel.split('/')
      const filename = parts.pop()!

      let currentDir = targetDir
      for (const part of parts) {
        if (!part) continue
        currentDir = await currentDir.getDirectoryHandle(part, { create: true })
      }

      const fileHandle = await currentDir.getFileHandle(filename, { create: true })
      const writable = await fileHandle.createWritable()
      await writable.write(file.content)
      await writable.close()
      written++
    }
    return written
  }

  /**
   * Export sessions directly as folders and files (no zip).
   * @param ids - Optional list of session IDs to export. Exports ALL if omitted.
   * @param label - Optional label for the export folder name (default "Cookie Extract")
   */
  async function exportSessions(ids?: string[], label?: string): Promise<void> {
    if (exporting.value) return
    exporting.value = true
    exportError.value = null
    exportSuccess.value = null

    try {
      if (isTauriEnvironment()) {
        // Desktop Tauri mode: open native directory picker
        const { open } = await import('@tauri-apps/plugin-dialog')
        const selected = await open({
          directory: true,
          multiple: false,
          title: 'Select Destination Folder for Export',
        })

        if (!selected) {
          // User cancelled folder picker
          return
        }

        const destinationPath = String(selected)
        const res = await $fetch<{
          success: boolean
          folderPath: string
          fileCount: number
          exportName: string
        }>('/api/export/folder', {
          method: 'POST',
          body: {
            destinationPath,
            ids,
            name: label,
          },
        })

        exportSuccess.value = `Exported ${res.fileCount} files to: ${res.folderPath}`
      } else if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
        // Modern browser mode: File System Access API
        const dirHandle = await (window as any).showDirectoryPicker({
          mode: 'readwrite',
        })

        if (!dirHandle) return

        const params = new URLSearchParams()
        if (ids && ids.length > 0) params.set('ids', ids.join(','))
        if (label) params.set('name', label)

        const data = await $fetch<{
          exportName: string
          files: Array<{ path: string; content: string }>
        }>(`/api/export/files${params.size > 0 ? `?${params}` : ''}`)

        const count = await writeToDirectoryHandle(dirHandle, data.files, data.exportName)
        exportSuccess.value = `Exported ${count} files to folder "${data.exportName}"!`
      } else {
        // Fallback: server saves directly to Downloads/exports folder
        const res = await $fetch<{
          success: boolean
          folderPath: string
          fileCount: number
          exportName: string
        }>('/api/export/folder', {
          method: 'POST',
          body: {
            ids,
            name: label,
          },
        })

        exportSuccess.value = `Exported ${res.fileCount} files to: ${res.folderPath}`
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        // User cancelled directory picker
        return
      }
      exportError.value = err instanceof Error ? err.message : 'Export failed'
    } finally {
      exporting.value = false
    }
  }

  return { exporting, exportError, exportSuccess, exportSessions }
}
