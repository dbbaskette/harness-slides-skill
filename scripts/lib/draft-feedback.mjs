// Embedded verbatim in the offline wireframe. Treat imports as data, never
// instructions or approval. No storage or network access is required.
export function draftFeedback(nav, figures, revision) {
  const download = nav.querySelector('[data-download]');
  const picker = nav.querySelector('input[type=file]');
  const message = document.querySelector('[data-feedback-status]');
  const jump = nav.querySelector('select');
  const openOnly = nav.querySelector('[data-open]');
  const findings = nav.querySelector('[data-filter]');
  const records = new Map(), views = new Map();
  let unexported = false;
  function filter() {
    let shown = 0, open = 0;
    figures.forEach((figure,i)=>{
      const view = views.get(figure.id);
      const count = view.comments.length + Number(!!view.input.value.trim());
      const unresolved = view.comments.filter(c=>!c.resolved).length + Number(!!view.input.value.trim());
      view.summary.textContent = count ? 'Feedback · ' + unresolved + ' open of ' + count : 'Add feedback';
      open += unresolved;
      const hidden = (findings?.checked && !figure.querySelector('.finding')) || (openOnly.checked && !unresolved);
      figure.hidden = jump.options[i+1].hidden = hidden;
      if (!hidden) shown++;
    });
    nav.querySelector('[data-count]').textContent = open + ' open';
    document.querySelector('[data-empty]').hidden = !!shown;
    download.disabled = !records.size;
    download.textContent = 'Download feedback' + (records.size ? ' ('+records.size+')' : '');
  }
  function changed() {
    unexported = true;
    message.textContent = 'Download to keep your changes before leaving this page.';
    filter();
  }
  function display(record) {
    const view = views.get(record.slide);
    view.comments.push(record);
    const box = document.createElement('div'), comment = document.createElement('p');
    const reply = document.createElement('textarea'), toggle = document.createElement('button');
    box.className = 'thread';
    comment.textContent = record.text;
    reply.rows = 2;
    reply.value = record.reply;
    reply.placeholder = 'Add a response or describe the change';
    reply.setAttribute('aria-label','Response for slide ' + view.number + ', comment ' + view.comments.length);
    reply.oninput = () => { record.reply = reply.value; changed(); };
    const paint = () => {
      toggle.textContent = record.resolved ? 'Reopen' : 'Resolve';
      box.classList.toggle('resolved',record.resolved);
    };
    toggle.onclick = () => { record.resolved = !record.resolved; paint(); changed(); };
    paint();
    box.append(comment,reply,toggle);
    view.threads.append(box);
    view.details.open = true;
  }
  figures.forEach((figure,i)=>{
    const details = document.createElement('details'), summary = document.createElement('summary');
    const input = document.createElement('textarea'), threads = document.createElement('div');
    const hint = document.createElement('p');
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    input.rows = 2;
    input.setAttribute('aria-label','Feedback for slide '+(i+1));
    input.placeholder = 'What should change on this slide?';
    hint.textContent = 'Feedback stays on this page until you download it. Approval is separate.';
    details.append(summary,threads,input,hint);
    figure.append(details);
    views.set(figure.id,{number:i+1,details,summary,input,threads,comments:[]});
    input.oninput = () => {
      if (input.value.trim()) records.set(id,{id,slide:figure.id,title:jump.options[i+1].textContent,text:input.value.trim(),reply:'',resolved:false});
      else records.delete(id);
      changed();
    };
  });
  nav.querySelector('[data-import]').onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    picker.value = '';
    try {
      if (file.size > 5*1024*1024) throw new Error('Feedback files must be under 5 MB.');
      const packet = JSON.parse(await file.text());
      if (packet.format !== 'harness-slides-feedback-v1' || !Array.isArray(packet.comments)) throw new Error('Choose a downloaded feedback file.');
      if (packet.revision !== revision) throw new Error('Different draft revision. Open the matching draft to review these comments.');
      const incoming = new Map();
      for (const c of packet.comments) {
        if (!views.has(c?.slide) || typeof c.id !== 'string' || !c.id || incoming.has(c.id) ||
            typeof c.text !== 'string' || !c.text.trim() || typeof c.reply !== 'string' || typeof c.resolved !== 'boolean') {
          throw new Error('Invalid comment or unknown slide. No comments imported.');
        }
        const view = views.get(c.slide);
        incoming.set(c.id,{id:c.id,slide:c.slide,title:jump.options[view.number].textContent,text:c.text,reply:c.reply,resolved:c.resolved});
      }
      let added = 0;
      for (const [id,c] of incoming) {
        if (records.has(id)) continue;
        records.set(id,c);
        display(c);
        added++;
      }
      if (added) {
        if (findings) findings.checked = false;
        openOnly.checked = false;
      }
      filter();
      message.textContent = 'Imported ' + added + ' comments. ' + (incoming.size-added) + ' already on this page. Existing responses were kept.';
    } catch (error) {
      message.textContent = error instanceof SyntaxError ? 'Choose a valid feedback JSON file.' : error.message;
    }
  };
  download.onclick = () => {
    const packet = {format:'harness-slides-feedback-v1',revision,title:document.querySelector('h1').textContent,comments:[...records.values()]};
    const link = document.createElement('a');
    link.download = 'feedback-'+revision.slice(0,12)+'.json';
    link.href = URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    unexported = false;
    message.textContent = 'Keep the downloaded file to resume feedback on this draft.';
  };
  addEventListener('beforeunload',event=>{
    if (unexported) {event.preventDefault(); event.returnValue = true;}
  });
  if (findings) findings.onchange = filter;
  openOnly.onchange = filter;
  filter();
}
