// Only fixed categories may cross from the lazy importer into React's error
// reporting. In particular, do not attach the original exception as a cause.
const descriptions = {
  LAB_STYLE_LOAD: '工具样式加载失败',
  LAB_MODULE_LOAD: '工具模块加载失败',
  LAB_VIEW_RENDER: '工具界面显示失败',
} as const

type FailureCode = keyof typeof descriptions
class LabLoadError extends Error {
  readonly code: 'LAB_STYLE_LOAD' | 'LAB_MODULE_LOAD'
  constructor(style: boolean) {
    const code = style ? 'LAB_STYLE_LOAD' : 'LAB_MODULE_LOAD'
    super(code)
    this.code = code
  }
}

export async function loadLabView<T>(load: () => Promise<T>): Promise<T> {
  try { return await load() }
  catch (error) {
    // The underlying localModule has already retained the stylesheet needed
    // for retry. The Vite message itself can contain a URL or local path.
    throw new LabLoadError(error instanceof Error && error.message.startsWith('Unable to preload CSS for '))
  }
}
export function labFailureCode(error: unknown): FailureCode {
  return error instanceof LabLoadError ? error.code : 'LAB_VIEW_RENDER'
}
export function labDiagnostic(code: FailureCode): string {
  return 'PROJECT ORBIT · ' + code + ' · ' + descriptions[code]
}
