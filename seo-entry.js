// Route preference only. All document parsing and audio generation use the shared workbench.
document.addEventListener('DOMContentLoaded',async()=>{
  if(document.getElementById('workbench')?.dataset.defaultOutput!=='m4b')return;
  const output=document.getElementById('output-format');
  if(output && await AudiobookOutput.supportedM4b()){
    output.value='m4b';output.dispatchEvent(new Event('change'));
  }
});
