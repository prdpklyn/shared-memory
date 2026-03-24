export async function render(container, shellApi) {
  container.innerHTML = `
    <section style="margin-bottom:18px">
      <p class="eyebrow">Developer View</p>
      <h2 style="margin:8px 0 0;font-family:'Iowan Old Style','Charter',serif;font-size:1.4rem">Pipeline Internals</h2>
      <p class="lede" style="margin:8px 0 0">
        The original component-oriented dashboard for low-level pipeline debugging.
        Switch back to the tabs above for the user-facing views.
      </p>
    </section>
    <section class="devview-frame">
      <iframe
        class="devview-iframe"
        src="/legacy"
        title="Legacy developer dashboard"
        loading="lazy"
      ></iframe>
    </section>
  `;

  shellApi?.setStatus?.('Showing developer view.');
}
