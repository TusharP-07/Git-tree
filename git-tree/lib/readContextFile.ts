import { MAX_CHARS, MAX_FILE, supportedPath, type ContextDocument } from "./projectContext";

async function extract(file:File, signal:AbortSignal):Promise<ContextDocument> {
  const path = file.webkitRelativePath || file.name;
  if (!supportedPath(path)) throw new Error("unsupported or excluded path");
  if (!file.size || file.size > MAX_FILE) throw new Error("empty or over 5 MiB");
  const buffer = await file.arrayBuffer();
  signal.throwIfAborted();
  const bytes = new Uint8Array(buffer);
  let text = "";
  if (/\.(pdf|docx)$/i.test(path)) {
    const worker = new Worker(new URL("./document.worker.ts",import.meta.url));
    try {
      const xml = await new Promise<string | undefined>((resolve,reject)=>{
        signal.onabort=()=>reject(signal.reason);
        worker.onmessage=e=>e.data.ok?resolve(e.data.xml):reject(Error("Invalid, unsupported or oversized document"));
        worker.onerror=()=>reject(Error("Document worker failed"));
        worker.postMessage({buffer,docx:/\.docx$/i.test(path)});
      });
      if(xml!==undefined){
        const doc=new DOMParser().parseFromString(xml,"application/xml");
        if(doc.querySelector("parsererror"))throw Error("Invalid DOCX");
        for(const p of Array.from(doc.getElementsByTagNameNS("*","p"))){
          text+=Array.from(p.getElementsByTagNameNS("*","t"),node=>node.textContent).join("")+"\n";
          if(text.length>MAX_CHARS)throw Error("Too much text");
        }
      }
    } finally {worker.terminate();signal.onabort=null;}
  }
  if (/\.pdf$/i.test(path)) {
    signal.throwIfAborted();
    const pdf = await import("pdfjs-dist");
    signal.throwIfAborted();
    pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdf.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false, maxImageSize: 4000000 });
    signal.onabort=()=>{void task.destroy();};
    try {
      const document = await task.promise;
      if(document.numPages>100) throw Error("PDF exceeds 100 pages");
      for(let i=1;i<=document.numPages;i++){
        signal.throwIfAborted();
        const page=await document.getPage(i);
        const reader=page.streamTextContent().getReader();
        while(true) {
          const {value,done}=await reader.read();
          if(done)break;
          for(const item of value.items) {
            if("str" in item)text+=item.str+(item.hasEOL?"\n":" ");
            if(text.length>MAX_CHARS)throw Error("Too much text");
          }
        }
        text+="\n";page.cleanup();
      }
    } finally {signal.onabort=null;await task.destroy();}
  } else if (!/\.docx$/i.test(path)) {
    text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if(/\.json$/i.test(path))JSON.parse(text);
  }
  text=text.replace(/\r\n?/g,"\n").trim();
  if(!text || text.includes("\0") || text.length>MAX_CHARS)throw Error("Empty, binary or over 160,000 characters");
  return {path,text};
}
export async function readContextFile(file: File): Promise<ContextDocument> {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(Error("Document timed out")),15000);
  try {return await extract(file,controller.signal);}
  finally {clearTimeout(timer);}
}
