import { python, exec } from './common.mjs';
export async function pptxTool(action, args, run = exec) {
  const helper = ['inspect','patch','compare'].includes(action) ? './pptx-edit.py' : ['align','changes'].includes(action) ? './pptx-align.py' : './pptx_tools.py';
  const { stdout } = await python(helper, [action, ...args], { maxBuffer: 16 * 1024 * 1024, timeout: 60000 }, run);
  try { return JSON.parse(stdout); } catch (error) { throw new Error(error.message); }
}
