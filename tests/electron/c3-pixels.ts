import { applySubjectAlpha } from '../../src/utils/subjectMatte';
import { ProgramCompositor, type CompositorPacingSample } from '../../src/engine/programCompositor';
import { DEFAULT_LAYER_STYLE, DEFAULT_LAYER_TRANSFORM } from '../../src/engine/sceneEngine';
import { ensureAiSegmenter, segmentSubjectWithAi, getAiVisionStatus, resetAiSegmentationTemporalBuffer, reportAiSegmentationFailure } from '../../src/utils/aiVision';
import { createCanvasProcessingContext, renderCameraFrame, type RenderPipelineOptions } from '../../src/utils/canvasProcessor';
import { DEFAULT_ADJUSTMENTS, DEFAULT_BACKGROUND_SETTINGS, DEFAULT_FOCUS_SETTINGS, DEFAULT_STABILIZATION_SETTINGS } from '../../src/types/camera';
import type { SceneLayer, StudioScene, StudioSource } from '../../src/types/studio';
const W=96,H=64;
function canvas(w=W,h=H) {const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function check(ok: unknown, msg: string) { if(!ok) throw Error(msg); }
function pixel(c:HTMLCanvasElement,x:number,y:number) {return [...c.getContext('2d')!.getImageData(x,y,1,1).data]}
function close(a:number[],b:number[],n=3) {return a.every((v,i)=>Math.abs(v-b[i])<=n)}
async function run(){
  const cam=canvas(); const ctx=cam.getContext('2d')!;
  const mask=canvas(), m=mask.getContext('2d')!;
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
  m.fillStyle='white';m.fillRect(32,0,32,H);
  m.fillStyle='rgba(255,255,255,0.5)';m.fillRect(64,0,16,H);
  applySubjectAlpha(ctx,mask,W,H,0);
  check(close(pixel(cam,10,32),[0,0,0,0]),'camera transparent');
  check(close(pixel(cam,48,32),[255,255,255,255]),'camera opaque');
  check(close(pixel(cam,70,32),[255,255,255,128]),'camera fractional alpha');
  const win=canvas();const winctx=win.getContext('2d')!;winctx.fillStyle='#2468ac';winctx.fillRect(0,0,W,H);
  const source:StudioSource[]=[{id:'win',kind:'window',name:'test window',createdAt:1,includeSystemAudio:false},{id:'cam',kind:'camera',name:'test camera',createdAt:1,deviceId:'',preferredWidth:W,preferredHeight:H,preferredFps:30}];
  const layer=(id:string,zIndex:number):SceneLayer=>({id,sourceId:id,name:id,zIndex,visible:true,locked:false,overrideSourceProcessing:false,transform:{...DEFAULT_LAYER_TRANSFORM},style:{...DEFAULT_LAYER_STYLE}});
  const scene:StudioScene={id:'test',name:'test',backgroundColor:'#000000',transition:{type:'cut',durationMs:0},layers:[layer('win',0),layer('cam',1)],audioSourceIds:[],createdAt:1,updatedAt:1};
  const results:unknown[]=[];
  for(const backend of ['canvas2d','webgl2'] as const){
    const out=canvas(); const comp=new ProgramCompositor({surface:out,width:W,height:H,preferredBackend:backend});
    check(comp.getBackendKind()===backend,'backend not available: '+backend);
    comp.setSceneData(scene,source);
    comp.setProcessedLayerSurface('win',{surface:win,width:W,height:H,alphaMode:'straight',frameVersion:1});
    comp.setProcessedLayerSurface('cam',{surface:cam,width:W,height:H,alphaMode:'straight',frameVersion:1,hasTransparentSubject:true});
    comp.renderFrameNow();
    const read=canvas();read.getContext('2d')!.drawImage(out,0,0);
    const a=pixel(read,10,32), b=pixel(read,48,32), c=pixel(read,70,32);
    check(close(a,[36,104,172,255]),backend+' unaffected window '+a);
    check(close(b,[255,255,255,255]),backend+' solid subject '+b);
    check(close(c,[146,180,214,255],5),backend+' fractional edge '+c);
    comp.setProcessedLayerSurface('cam',{surface:cam,width:W,height:H,alphaMode:'premultiplied',frameVersion:3,hasTransparentSubject:true});
    comp.renderFrameNow();read.getContext('2d')!.drawImage(out,0,0);
    const premultEdge=pixel(read,70,32);
    check(close(pixel(read,10,32),[36,104,172,255]),backend+' premult unaffected window');
    check(close(pixel(read,48,32),[255,255,255,255]),backend+' premult solid subject');
    check(close(premultEdge,[146,180,214,255],5),backend+' premult fractional edge '+premultEdge);
    results.push({backend,premultEdge});
    ctx.fillStyle='#f00000';ctx.fillRect(0,0,W,H);
    comp.setProcessedLayerSurface('cam',{surface:cam,width:W,height:H,alphaMode:'straight',frameVersion:2,hasTransparentSubject:false});
    comp.renderFrameNow();read.getContext('2d')!.drawImage(out,0,0);
    check(close(pixel(read,10,32),[240,0,0,255]),backend+' recovery original');
    comp.dispose();
    ctx.fillStyle='white';ctx.fillRect(0,0,W,H);applySubjectAlpha(ctx,mask,W,H,0);
    results.push({backend,window:a,subject:b,edge:c,recovery:true});
  }
  const raw=canvas(320,180);const rc=raw.getContext('2d')!;rc.fillStyle='#2468ac';rc.fillRect(0,0,320,180);
  const proc=canvas(320,180);const pc=proc.getContext('2d')!;
  const opts={width:320,height:180,mirror:false,flipVertical:false,fitMode:'cover' as const,zoom:1,panX:0,panY:0,filterId:'none' as const,effectId:'none' as const,adjustments:DEFAULT_ADJUSTMENTS,focus:DEFAULT_FOCUS_SETTINGS,stabilization:DEFAULT_STABILIZATION_SETTINGS,background:{...DEFAULT_BACKGROUND_SETTINGS,mode:'transparent' as const},branding:{showTimestamp:false,showLowerThird:false,lowerThirdName:'',lowerThirdTitle:'',cinemaFrame:false},abSplitEnabled:false,abSplitPosition:.5,cameraOnlyAlpha:true};
  // An asymmetric frame verifies the exact correction used by the Studio camera pipeline.
  const rotated = canvas(180, 320);
  rc.fillStyle = '#ef0000';
  rc.fillRect(0, 0, 160, 180);
  rc.fillStyle = '#0000ef';
  rc.fillRect(160, 0, 160, 180);
  renderCameraFrame(rotated.getContext('2d')!, raw, 320, 180, {
    ...opts, width: 180, height: 320, rotation: 90, fitMode: 'contain',
    background: DEFAULT_BACKGROUND_SETTINGS,
  });
  check(close(pixel(rotated, 90, 30), [239, 0, 0, 255]), '90° correction top');
  check(close(pixel(rotated, 90, 290), [0, 0, 239, 255]), '90° correction bottom');
  rc.fillStyle = '#2468ac';
  rc.fillRect(0, 0, 320, 180);

  const initial=renderCameraFrame(pc,raw,320,180,opts);
  check(initial===false,'loading must not claim alpha');
  check(pixel(proc,160,90)[3]===255,'loading retains original');
  const model=await ensureAiSegmenter();
  check(model,'local MediaPipe model unavailable: '+JSON.stringify(getAiVisionStatus()));
  resetAiSegmentationTemporalBuffer();
  const actual=segmentSubjectWithAi(raw,50,55);
  check(actual,'real model did not produce confidence mask');
  const success=renderCameraFrame(pc,raw,320,180,opts);
  check(success===true,'actual pipeline did not report alpha');
  const actualAlpha=pixel(proc,160,90)[3];
  reportAiSegmentationFailure(new Error('controlled test-only fault'));
  check(getAiVisionStatus().segmenter==='error','failure status not propagated');
  check(renderCameraFrame(pc,raw,320,180,opts)===false,'failure must not claim alpha');
  check(pixel(proc,160,90)[3]===255,'failure must retain the original background');
  await new Promise(r=>setTimeout(r,1600));
  check(await ensureAiSegmenter(),'CPU recovery failed');
  check(renderCameraFrame(pc,raw,320,180,opts)===true,'real matte did not recover');
  const guide=canvas(1280,720);const gc=guide.getContext('2d')!;gc.fillStyle='#2468ac';gc.fillRect(0,0,1280,720);
  const times:number[]=[];
  for(let i=0;i<6;i++){const start=performance.now();const matte=segmentSubjectWithAi(guide,50,55,true);
    check(matte && matte.width===960 && matte.height===540,'refined mask resolution');
    if(i>0)times.push(performance.now()-start);
  }
  results.push({model:'local MediaPipe loaded and produced mask',dimensions:[actual!.width,actual!.height],alpha:actualAlpha,loadingFallback:true,errorFallback:true,cpuRecovery:true,refinedDimensions:[960,540],maskPipelineMs:times});

  // CP-P03-B: Equivalencia de píxeles Canvas2D vs WebGL2 en blend modes (normal, screen, multiply, overlay)
  // con fondo opaco, fondo semitransparente/transparente, alfa parcial, opacidad, borde redondeado, orden de capas y fade.
  const blendModes = ['normal', 'screen', 'multiply', 'overlay'] as const;
  const baseOpaque = canvas();
  const baseOpaqueCtx = baseOpaque.getContext('2d')!;
  baseOpaqueCtx.fillStyle = '#3874b0';
  baseOpaqueCtx.fillRect(0, 0, W, H);

  const basePartial = canvas();
  const basePartialCtx = basePartial.getContext('2d')!;
  basePartialCtx.clearRect(0, 0, W, H);
  basePartialCtx.fillStyle = 'rgba(56, 116, 176, 0.5)';
  basePartialCtx.fillRect(0, 0, W, H);

  const blendSrc = canvas();
  const blendSrcCtx = blendSrc.getContext('2d')!;
  blendSrcCtx.clearRect(0, 0, W, H);
  // Mitad izquierda: color vivo opaco con opacidad de capa 0.8
  blendSrcCtx.fillStyle = 'rgba(210, 96, 48, 1)';
  blendSrcCtx.fillRect(0, 0, W / 2, H);
  // Mitad derecha: alfa parcial (128/255) para validar composición Porter-Duff + blend
  blendSrcCtx.fillStyle = 'rgba(210, 96, 48, 0.502)';
  blendSrcCtx.fillRect(W / 2, 0, W / 2, H);

  const blendSources: StudioSource[] = [
    { id: 'base', kind: 'image', name: 'base', assetRef: 'test://base', intrinsicWidth: W, intrinsicHeight: H, createdAt: 1 },
    { id: 'top', kind: 'image', name: 'top', assetRef: 'test://top', intrinsicWidth: W, intrinsicHeight: H, createdAt: 1 },
  ];

  const blendCompareResults: Record<string, unknown> = {};

  for (const mode of blendModes) {
    const sampleMode = (backdropKind: 'opaque' | 'partial') => {
      const outputs: Record<'canvas2d' | 'webgl2', { left: number[]; right: number[]; border: number[]; fade: number[] }> = {
        canvas2d: { left: [], right: [], border: [], fade: [] },
        webgl2: { left: [], right: [], border: [], fade: [] },
      };
      for (const backend of ['canvas2d', 'webgl2'] as const) {
        let fakeNow = 1000;
        const out = canvas();
        const comp = new ProgramCompositor({
          surface: out,
          width: W,
          height: H,
          preferredBackend: backend,
          now: () => fakeNow,
        });
        const sceneA: StudioScene = {
          id: 'blend-a',
          name: 'blend-a',
          backgroundColor: backdropKind === 'opaque' ? '#000000' : 'rgba(0,0,0,0)',
          transition: { type: 'cut', durationMs: 0 },
          layers: [
            {
              id: 'l_base',
              sourceId: 'base',
              name: 'base',
              zIndex: 0,
              visible: true,
              locked: false,
              overrideSourceProcessing: false,
              transform: { ...DEFAULT_LAYER_TRANSFORM },
              style: { ...DEFAULT_LAYER_STYLE },
            },
            {
              id: 'l_top',
              sourceId: 'top',
              name: 'top',
              zIndex: 1,
              visible: true,
              locked: false,
              overrideSourceProcessing: false,
              transform: { ...DEFAULT_LAYER_TRANSFORM, x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
              style: {
                ...DEFAULT_LAYER_STYLE,
                opacity: 0.8,
                blendMode: mode,
                maskShape: 'rounded',
                borderRadiusPx: 8,
                borderWidthPx: 2,
                borderColor: '#ffffff',
              },
            },
          ],
          audioSourceIds: [],
          createdAt: 1,
          updatedAt: 1,
        };
        const sceneB: StudioScene = {
          id: 'blend-b',
          name: 'blend-b',
          backgroundColor: '#102030',
          transition: { type: 'fade', durationMs: 400 },
          layers: [
            {
              id: 'l_b',
              sourceId: 'base',
              name: 'base',
              zIndex: 0,
              visible: true,
              locked: false,
              overrideSourceProcessing: false,
              transform: { ...DEFAULT_LAYER_TRANSFORM },
              style: { ...DEFAULT_LAYER_STYLE },
            },
          ],
          audioSourceIds: [],
          createdAt: 1,
          updatedAt: 1,
        };

        comp.setSceneData(sceneA, blendSources);
        comp.setProcessedLayerSurface('base', {
          surface: backdropKind === 'opaque' ? baseOpaque : basePartial,
          width: W,
          height: H,
          alphaMode: 'straight',
          frameVersion: 1,
        });
        comp.setProcessedLayerSurface('top', {
          surface: blendSrc,
          width: W,
          height: H,
          alphaMode: 'straight',
          frameVersion: 1,
        });
        comp.renderFrameNow();

        const read = canvas();
        const readCtx = read.getContext('2d')!;
        readCtx.fillStyle = '#000000';
        readCtx.fillRect(0, 0, W, H);
        readCtx.drawImage(out, 0, 0);
        outputs[backend].left = pixel(read, 28, 32);
        outputs[backend].right = pixel(read, 68, 32);
        outputs[backend].border = pixel(read, 48, 7);

        comp.transitionToScene(sceneB, { type: 'fade', durationMs: 400 });
        fakeNow += 200;
        comp.renderFrameNow();
        readCtx.fillStyle = '#000000';
        readCtx.fillRect(0, 0, W, H);
        readCtx.drawImage(out, 0, 0);
        outputs[backend].fade = pixel(read, 28, 32);
        comp.dispose();
      }

      check(
        close(outputs.canvas2d.left, outputs.webgl2.left, 6),
        `CP-P03-B ${mode} (${backdropKind}) left mismatch c2d=${outputs.canvas2d.left} gl=${outputs.webgl2.left}`
      );
      check(
        close(outputs.canvas2d.right, outputs.webgl2.right, 6),
        `CP-P03-B ${mode} (${backdropKind}) right partial-alpha mismatch c2d=${outputs.canvas2d.right} gl=${outputs.webgl2.right}`
      );
      check(
        close(outputs.canvas2d.border, outputs.webgl2.border, 10),
        `CP-P03-B ${mode} (${backdropKind}) border mismatch c2d=${outputs.canvas2d.border} gl=${outputs.webgl2.border}`
      );
      check(
        close(outputs.canvas2d.fade, outputs.webgl2.fade, 8),
        `CP-P03-B ${mode} (${backdropKind}) fade mismatch c2d=${outputs.canvas2d.fade} gl=${outputs.webgl2.fade}`
      );
      return outputs;
    };

    blendCompareResults[mode] = {
      opaque: sampleMode('opaque'),
      partial: sampleMode('partial'),
    };
  }

  // Asegura que screen, multiply y overlay producen colores genuinamente distintos entre sí en WebGL2
  const scrPx = (blendCompareResults.screen as { opaque: { webgl2: { left: number[] } } }).opaque.webgl2.left;
  const mulPx = (blendCompareResults.multiply as { opaque: { webgl2: { left: number[] } } }).opaque.webgl2.left;
  const ovlPx = (blendCompareResults.overlay as { opaque: { webgl2: { left: number[] } } }).opaque.webgl2.left;
  check(!close(scrPx, mulPx, 10), 'screen and multiply must not collapse');
  check(!close(scrPx, ovlPx, 10), 'screen and overlay must not collapse');
  check(!close(mulPx, ovlPx, 10), 'multiply and overlay must not collapse');

  results.push({ cpP03BBlendParity: blendCompareResults });
  return results;
}
async function measureTwoSourcePacing(width: number, height: number, filtered = false) {
  const sources: StudioSource[] = [
    { id: 'display', kind: 'window', name: 'Synthetic display', createdAt: 1, includeSystemAudio: false },
    {
      id: 'camera', kind: 'camera', name: 'Synthetic camera', createdAt: 1,
      deviceId: '', preferredWidth: width, preferredHeight: height, preferredFps: 30,
    },
  ];
  const scene: StudioScene = {
    id: 'pacing', name: 'Two-source pacing', backgroundColor: '#000',
    transition: { type: 'cut', durationMs: 0 }, audioSourceIds: [], createdAt: 1, updatedAt: 1,
    layers: sources.map((source, zIndex) => ({
      id: source.id, sourceId: source.id, name: source.name, zIndex,
      visible: true, locked: false, overrideSourceProcessing: false,
      transform: zIndex === 0 ? { ...DEFAULT_LAYER_TRANSFORM } : {
        ...DEFAULT_LAYER_TRANSFORM, x: 0.68, y: 0.68, width: 0.29, height: 0.29,
        crop: filtered ? { left: 0.08, right: 0.08, top: 0.05, bottom: 0.05 } : DEFAULT_LAYER_TRANSFORM.crop,
      },
      style: { ...DEFAULT_LAYER_STYLE },
    })),
  };
  const surfaces = sources.map(() => canvas(width, height));
  const contexts = surfaces.map((surface) => surface.getContext('2d')!);
  const processedCamera = canvas(width, height);
  const processedContext = processedCamera.getContext('2d')!;
  const cameraPipeline = createCanvasProcessingContext("pacing-camera");
  const cameraOptions: RenderPipelineOptions = {
    width, height, mirror: false, flipVertical: false, fitMode: 'contain', zoom: 1, panX: 0, panY: 0,
    filterId: 'ig-clarendon', effectId: 'none', adjustments: DEFAULT_ADJUSTMENTS,
    focus: DEFAULT_FOCUS_SETTINGS, stabilization: DEFAULT_STABILIZATION_SETTINGS,
    background: DEFAULT_BACKGROUND_SETTINGS,
    branding: { showTimestamp: false, showLowerThird: false, lowerThirdName: '', lowerThirdTitle: '', cinemaFrame: false },
    abSplitEnabled: false, abSplitPosition: 0.5,
  };
  const results = [];

  for (const backend of ['webgl2', 'canvas2d'] as const) {
    const output = canvas(width, height);
    document.body.append(output);
    const compositor = new ProgramCompositor({
      surface: output, width, height, fps: 30, preferredBackend: backend,
    });
    check(compositor.getBackendKind() === backend, 'Pacing backend unavailable: ' + backend);
    compositor.setSceneData(scene, sources);
    try {
      const result = await new Promise<{
        backend: typeof backend;
        width: number;
        height: number;
        elapsedMs: number;
        frames: number;
        fps: number;
        missedFrameSlots: number;
        averageRenderMs: number;
        maxRenderMs: number;
        filterFrames: number;
        averageFilterMs: number;
        maxFilterMs: number;
      }>((resolve) => {
        let frameVersion = 0;
        let filterFrames = 0;
        let totalFilterMs = 0;
        let maxFilterMs = 0;
        const samples: Readonly<CompositorPacingSample>[] = [];
        let lastSample: Readonly<CompositorPacingSample> | null = null;
        const step = () => {
          const didRender = compositor.step();
          if (didRender || frameVersion === 0) {
            frameVersion += 1;
            contexts.forEach((context, index) => {
              context.fillStyle = `hsl(${(frameVersion * 2 + index * 120) % 360} 50% 35%)`;
              context.fillRect(0, 0, width, height);
              let surface = surfaces[index];
              if (filtered && sources[index].kind === 'camera') {
                const start = performance.now();
                renderCameraFrame(processedContext, surface, width, height, cameraOptions, null, undefined, null, cameraPipeline);
                if (samples.length > 0) {
                  const elapsed = performance.now() - start;
                  filterFrames += 1;
                  totalFilterMs += elapsed;
                  maxFilterMs = Math.max(maxFilterMs, elapsed);
                }
                surface = processedCamera;
              }
              compositor.setProcessedLayerSurface(sources[index].id, {
                surface, width, height, alphaMode: 'straight', frameVersion,
              });
            });
          }
          const { pacingSample } = compositor.getStats();
          if (pacingSample && pacingSample !== lastSample) {
            samples.push(pacingSample);
            lastSample = pacingSample;
          }
          if (samples.length < 3) {
            requestAnimationFrame(step);
            return;
          }
          const measured = samples.slice(1);
          const elapsedMs = measured.reduce((sum, sample) => sum + sample.elapsedMs, 0);
          const frames = measured.reduce((sum, sample) => sum + sample.frames, 0);
          resolve({
            backend, width, height, elapsedMs, frames, fps: frames * 1000 / elapsedMs,
            missedFrameSlots: measured.reduce((sum, sample) => sum + sample.missedFrameSlots, 0),
            averageRenderMs: measured.reduce(
              (sum, sample) => sum + sample.averageRenderMs * sample.frames, 0
            ) / frames,
            maxRenderMs: Math.max(...measured.map((sample) => sample.maxRenderMs)),
            filterFrames, averageFilterMs: filterFrames > 0 ? totalFilterMs / filterFrames : 0,
            maxFilterMs,
          });
        };
        requestAnimationFrame(step);
      });
      results.push(result);
    } finally {
      compositor.dispose();
      output.remove();
    }
  }
  return results;
}

(window as any).c3Run = run;
(window as any).measureTwoSourcePacing = measureTwoSourcePacing;

