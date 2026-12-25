import MarkdownIt from "markdown-it";

// Display formatting is independent of the speech-cleaned text. No raw HTML,
// remote images, active links, scripts, or other network content are permitted
// in the Electron window, even when a model includes them in a reply.
const markdown = new MarkdownIt({html:false,linkify:false,typographer:false,breaks:true});
markdown.renderer.rules.link_open=()=>'<span class="reading-link">';
markdown.renderer.rules.link_close=()=>'</span>';
markdown.renderer.rules.image=(tokens,index)=>{
  const alt=tokens[index].content||"";
  return '<span class="reading-image-label">'+markdown.utils.escapeHtml(alt)+'</span>';
};
export function renderReadingMarkdown(text:string):string {
  return markdown.render(text);
}
