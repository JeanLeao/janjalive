import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { gotoRoom } from './fixtures/rooms';

async function syntheticCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      configurable: true,
      value: async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const context = canvas.getContext('2d')!;
        let frame = 0;
        setInterval(() => {
          context.fillStyle = frame++ % 2 ? '#1f6feb' : '#0d1117';
          context.fillRect(0, 0, 640, 360);
        }, 50);
        const stream = canvas.captureStream(20);
        if ((window as any).testAudio) {
          const audio = new AudioContext();
          const oscillator = audio.createOscillator();
          const destination = audio.createMediaStreamDestination();
          oscillator.connect(destination);
          oscillator.start();
          await audio.resume();
          stream.addTrack(destination.stream.getAudioTracks()[0]);
        }
        return stream;
      },
    });
  });
}

async function liveRoom(browser: Browser, name: string): Promise<{ contexts: BrowserContext[]; host: Page; viewer: Page }> {
  const viewport = { width: 1280, height: 650 };
  const contexts = await Promise.all([browser.newContext({ viewport }), browser.newContext({ viewport })]);
  const [host, viewer] = await Promise.all(contexts.map(context => context.newPage()));
  const room = `/room/${name}-${Date.now()}`;
  await syntheticCapture(host);
  await gotoRoom(host, room);
  await gotoRoom(viewer, room);
  await viewer.mouse.click(5, 300);
  await host.getByRole('button', { name: 'Compartilhar tela', exact: true }).last().click();
  await expect.poll(() => viewer.evaluate(() => [...document.querySelectorAll('video')].some(video => video.videoWidth > 0))).toBe(true);
  return { contexts, host, viewer };
}

// Loudness of what the player itself renders, not merely of what WebRTC delivered.
async function playerLoudness(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const video = [...document.querySelectorAll('video')].find(element => element.srcObject) as HTMLVideoElement & { captureStream: () => MediaStream };
    const rendered = video.captureStream();
    if (video.muted || video.paused || rendered.getAudioTracks().length === 0) return 0;
    const context = new AudioContext();
    await context.resume();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(rendered).connect(analyser);
    await new Promise(resolve => setTimeout(resolve, 400));
    const samples = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(samples);
    await context.close();
    return Math.max(...samples.map(sample => Math.abs(sample - 128)));
  });
}

test('viewer hears audio added during a live share without reloading', async ({ browser }) => {
  const { contexts, host, viewer } = await liveRoom(browser, 'screen-audio');
  try {
    await expect(viewer.getByText('Tela com áudio', { exact: true })).toHaveCount(0);
    await host.evaluate(() => { (window as any).testAudio = true; });
    await host.screenshot({ path: test.info().outputPath('add-audio.png') });
    await host.getByRole('button', { name: 'Adicionar áudio', exact: true }).click();
    await expect(viewer.getByText('Tela com áudio', { exact: true })).toBeVisible();
    await expect.poll(() => playerLoudness(viewer), { timeout: 15000 }).toBeGreaterThan(5);
    await expect(host.getByRole('button', { name: 'Adicionar áudio', exact: true })).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('stage tools fit a short window and fullscreen overlays hide until the pointer moves', async ({ browser }) => {
  const { contexts, viewer } = await liveRoom(browser, 'screen-chrome');
  try {
    const expand = viewer.getByRole('button', { name: 'Expandir ferramentas', exact: true });
    if (await expand.isVisible()) await expand.click();
    const rail = viewer.locator('.stage-controls-scroll');
    const railFits = () => rail.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const clipped = [...element.querySelectorAll('button')].filter(button => {
        const box = button.getBoundingClientRect();
        return box.left < bounds.left || box.right > bounds.right || box.bottom > bounds.bottom;
      });
      return clipped.length;
    });
    await expect.poll(railFits).toBe(0);
    await viewer.screenshot({ path: test.info().outputPath('rail.png') });
    await viewer.getByRole('button', { name: 'Tela cheia', exact: true }).click();
    const badge = viewer.locator('.stage-streamer-badge');
    await viewer.mouse.move(600, 300);
    await expect(badge).toHaveCSS('opacity', '1');
    await viewer.screenshot({ path: test.info().outputPath('fullscreen-active.png') });
    await expect(badge).toHaveCSS('opacity', '0', { timeout: 6000 });
    await expect(viewer.locator('.stage-view-controls')).toHaveCSS('opacity', '0');
    await viewer.screenshot({ path: test.info().outputPath('fullscreen-idle.png') });
    await viewer.mouse.move(620, 320);
    await expect(badge).toHaveCSS('opacity', '1');
    await expect(viewer.locator('.stage-view-controls')).toHaveCSS('opacity', '1');
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
