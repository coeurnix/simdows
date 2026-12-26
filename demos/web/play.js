const $ = id => document.getElementById(id), os = $('os');
$('go').onclick = async () => { $('start').remove(); os.hidden = $('full').hidden = false; await customElements.whenDefined('simdows-os'); os.boot().catch(() => {}); };
$('full').onclick = () => os.requestFullscreen?.().then(() => os.focus());
// Leaving by accident would end the program.
addEventListener('beforeunload', e => { if (os.state === 'running') e.preventDefault(); });
