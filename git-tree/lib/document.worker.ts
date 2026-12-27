import JSZip from "jszip";

const MAX_EXPANDED = 16 * 1024 * 1024;
async function word(buffer:ArrayBuffer) {
  const archive = await JSZip.loadAsync(buffer);
  if (Object.keys(archive.files).length > 512) throw Error();
  const file = archive.file("word/document.xml");
  if (!file) throw Error();
  // Only inflate the document body. Ignore macros, images and external relationships.
  const stream = (file as unknown as {internalStream(t:"uint8array"):JSZip.JSZipStreamHelper<Uint8Array>}).internalStream("uint8array");
  const decoder = new TextDecoder("utf-8",{fatal:true});
  return new Promise<string>((resolve,reject)=>{
    let size=0, xml="";
    stream.on("data", chunk=>{
      size+=chunk.byteLength;
      if(size>4*1024*1024){stream.pause();reject(Error());return;}
      try {xml+=decoder.decode(chunk,{stream:true});} catch {stream.pause();reject(Error());}
    }).on("error",reject).on("end",()=>{
      try {
        xml+=decoder.decode();
        if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error();
        if ((xml.match(/<w:(?:lastRenderedPageBreak\b|br\b[^>]*w:type="page")/g)?.length??0)>=100) throw Error();
        resolve(xml);
      } catch {reject(Error());}
    }).resume();
  });
}
async function pdf(buffer:ArrayBuffer) {
  const text=new TextDecoder("latin1").decode(buffer);
  if (!text.startsWith("%PDF-") || /\/Encrypt\b|\/Filter\s*\[|\/(?:LZWDecode|RunLengthDecode|JBIG2Decode|JPXDecode)\b/.test(text)) throw Error();
  let total=buffer.byteLength, count=0;
  // Bound deflate expansion before giving the PDF to the rendering library.
  for(const m of text.matchAll(/\bstream\r?\n/g)){
    if(++count>2000) throw Error();
    const start=m.index!+m[0].length;
    const end=text.indexOf("endstream",start);
    if(end<0)throw Error();
    const dict=text.slice(Math.max(0,m.index!-4096),m.index);
    if(!/\/(?:FlateDecode|Fl)\b/.test(dict.slice(dict.lastIndexOf("endstream")+1))) continue;
    const reader=new Blob([buffer.slice(start,start+text.slice(start,end).replace(/\r?\n$/, "").length)]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.length;
      if(total>MAX_EXPANDED){void reader.cancel();throw Error();}
    }
  }
}
self.onmessage=async ({data}:{data:{buffer:ArrayBuffer;docx:boolean}})=>{
  try {
    const xml=data.docx?await word(data.buffer):await pdf(data.buffer);
    self.postMessage({ok:true,xml});
  } catch {self.postMessage({ok:false});}
};
