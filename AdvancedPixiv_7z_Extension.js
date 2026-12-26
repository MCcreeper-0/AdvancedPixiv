// ==UserScript==
// @name         AdvancedPixiv 7z Extension
// @namespace    https://pixiv.net/
// @version      1.0.0
// @description  为 AdvancedPixiv 提供可选的 7z LZMA2 固实压缩能力（外部库需要引用） | Adds optional 7z LZMA2 solid compression capability to AdvancedPixiv (requires referencing an external library)
// @author       MCcreeper_0, ChatGPT
// @match        https://www.pixiv.net/*
// @grant        none
// @run-at       document-start
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* =========================================================
   * 基础配置
   * ========================================================= */

  const CHANNEL = 'advancedpixiv-7z-v1';

  // 固定版本，避免上游更新造成接口变化。
  const LIBRARY_URL =
    'https://cdn.jsdelivr.net/npm/7z-wasm@1.2.0/7zz.umd.js';

  const WASM_URL =
    'https://cdn.jsdelivr.net/npm/7z-wasm@1.2.0/7zz.wasm';

  const INIT_TIMEOUT = 120000;
  const COMPRESS_TIMEOUT = 30 * 60 * 1000;

  const COMPRESSION_LEVEL = 7;
  const DICTIONARY_SIZE = '32m';

  // 所有压缩请求共用一个队列，同时最多运行一个 WASM Worker。
  const jobs = new Map();
  const queue = [];

  let activeJob = null;


  /* =========================================================
   * 页面通信
   * ========================================================= */

  function postToPage(type, requestId, extra, transfer) {
    const message = Object.assign({
      channel: CHANNEL,
      sender: 'addon',
      type,
      requestId,
    }, extra || {});

    if (transfer && transfer.length) {
      window.postMessage(message, location.origin, transfer);
    } else {
      window.postMessage(message, location.origin);
    }
  }


  /* =========================================================
   * 文件名安全检查
   * ========================================================= */

  function isSafeFileName(name) {
    return typeof name === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) &&
      name !== '.' &&
      name !== '..';
  }


  /* =========================================================
   * 生成独立 Worker 源码
   * ========================================================= */

  function createWorkerSource() {
    return `
      'use strict';

      const LIBRARY_URL = ${JSON.stringify(LIBRARY_URL)};
      const WASM_URL = ${JSON.stringify(WASM_URL)};
      const COMPRESSION_LEVEL = ${COMPRESSION_LEVEL};
      const DICTIONARY_SIZE = ${JSON.stringify(DICTIONARY_SIZE)};

      let sevenZip = null;
      let exitCode = null;
      let working = false;


      function send(type, extra, transfer) {
        const message = Object.assign({ type }, extra || {});

        if (transfer && transfer.length) {
          self.postMessage(message, transfer);
        } else {
          self.postMessage(message);
        }
      }


      // 解析 7-Zip 输出的百分比进度。
      function reportOutput(value) {
        const line = String(value || '');
        const match = line.match(/(\\\\d{1,3})%/);

        if (match) {
          const percent = Math.max(
            0,
            Math.min(100, Number(match[1]))
          );

          send('progress', {
            percent: 20 + Math.round(percent * 0.8),
            stage: '正在执行 LZMA2 固实压缩'
          });
        }
      }


      // Emscripten 在 callMain 结束时可能抛出 ExitStatus。
      function isExitStatus(error) {
        return !!error && (
          error.name === 'ExitStatus' ||
          (
            error.constructor &&
            error.constructor.name === 'ExitStatus'
          )
        );
      }


      /* =====================================================
       * 初始化压缩引擎
       * ===================================================== */

      async function initialize() {
        try {
          // 加载固定版本的 UMD 构建。
          importScripts(LIBRARY_URL);

          if (typeof self.SevenZip !== 'function') {
            throw new Error(
              '7z-wasm 未提供 SevenZip 工厂函数'
            );
          }

          // 主动下载 WASM，并传递给 Emscripten 初始化器。
          const response = await fetch(WASM_URL, {
            mode: 'cors',
            credentials: 'omit',
            cache: 'force-cache'
          });

          if (!response.ok) {
            throw new Error(
              'WASM 下载失败：HTTP ' + response.status
            );
          }

          const wasmBinary = await response.arrayBuffer();

          if (!wasmBinary || wasmBinary.byteLength < 100000) {
            throw new Error('WASM 文件为空或不完整');
          }

          sevenZip = await self.SevenZip({
            wasmBinary,

            print: reportOutput,
            printErr: reportOutput,

            onExit: function (code) {
              exitCode = Number(code);
            }
          });

          if (
            !sevenZip ||
            !sevenZip.FS ||
            typeof sevenZip.callMain !== 'function'
          ) {
            throw new Error('7z-wasm 初始化结果不完整');
          }

          send('ready');

        } catch (error) {
          send('init-error', {
            message: error && error.message
              ? error.message
              : String(error)
          });
        }
      }


      /* =====================================================
       * 执行 7z 固实压缩
       * ===================================================== */

      async function compress(files) {
        if (working) {
          throw new Error('当前 Worker 已经有压缩任务');
        }

        if (!sevenZip) {
          throw new Error('7z 引擎尚未初始化');
        }

        if (!Array.isArray(files) || files.length === 0) {
          throw new Error('没有收到需要压缩的文件');
        }

        working = true;
        exitCode = null;

        const fs = sevenZip.FS;

        fs.mkdir('/input');
        fs.mkdir('/output');

        const names = [];

        // 将图片逐一写入 WASM 虚拟文件系统。
        for (let i = 0; i < files.length; i++) {
          const file = files[i];

          if (
            !file ||
            !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(file.name || '')
          ) {
            throw new Error('文件名不符合安全规则');
          }

          if (!(file.data instanceof ArrayBuffer)) {
            throw new Error(
              '文件数据格式无效：' + file.name
            );
          }

          const bytes = new Uint8Array(file.data);

          if (!bytes.length) {
            throw new Error(
              '文件内容为空：' + file.name
            );
          }

          fs.writeFile('/input/' + file.name, bytes);

          // 保留原有的输入顺序，保证页码顺序不变。
          names.push(file.name);

          // 写入后尽早清除原始 ArrayBuffer 引用。
          file.data = null;

          send('progress', {
            percent: Math.round(
              ((i + 1) / files.length) * 20
            ),
            stage: '正在准备压缩数据'
          });
        }

        files = null;

        fs.chdir('/input');

        if (!names.length) {
          throw new Error('没有可打包的图片文件');
        }


        // LZMA2 + Solid 固实压缩。
        const args = [
          'a',
          '-t7z',

          '-m0=LZMA2',
          '-mx=' + COMPRESSION_LEVEL,
          '-md=' + DICTIONARY_SIZE,

          '-ms=on',
          '-mmt=1',

          // 将进度输出至标准输出。
          '-bsp1',

          '/output/AdvancedPixiv.7z',

          ...names
        ];


        // 每个 Worker 只执行一次 callMain。
        try {
          sevenZip.callMain(args);

        } catch (error) {
          if (!isExitStatus(error)) {
            throw error;
          }

          if (Number.isFinite(Number(error.status))) {
            exitCode = Number(error.status);
          }
        }

        if (exitCode !== null && exitCode !== 0) {
          throw new Error(
            '7-Zip 压缩进程退出，代码：' + exitCode
          );
        }


        /* =================================================
         * 读取并检查压缩结果
         * ================================================= */

        const output = fs.readFile(
          '/output/AdvancedPixiv.7z'
        );

        if (
          !(output instanceof Uint8Array) ||
          output.length < 32
        ) {
          throw new Error('7z 输出文件为空或不完整');
        }

        // 验证 7z 文件签名。
        const signature = [
          0x37, 0x7a, 0xbc,
          0xaf, 0x27, 0x1c
        ];

        for (let i = 0; i < signature.length; i++) {
          if (output[i] !== signature[i]) {
            throw new Error('压缩结果不是有效的 7z 文件');
          }
        }

        // 优先直接转移输出缓冲区。
        const resultBuffer = (
          output.byteOffset === 0 &&
          output.byteLength === output.buffer.byteLength
        )
          ? output.buffer
          : output.slice().buffer;

        send(
          'result',
          { buffer: resultBuffer },
          [resultBuffer]
        );
      }


      /* =====================================================
       * Worker 消息入口
       * ===================================================== */

      self.addEventListener('message', async function (event) {
        const message = event.data || {};

        try {
          if (message.type === 'init') {
            await initialize();

          } else if (message.type === 'compress') {
            await compress(message.files);
          }

        } catch (error) {
          send('error', {
            message: error && error.message
              ? error.message
              : String(error)
          });
        }
      });
    `;
  }


  /* =========================================================
   * Worker / Job 资源清理
   * ========================================================= */

  function removeQueuedJob(job) {
    const index = queue.indexOf(job);

    if (index >= 0) {
      queue.splice(index, 1);
    }
  }


  function cleanupJob(job) {
    if (!job || job.closed) return;

    job.closed = true;

    if (job.timer) {
      clearTimeout(job.timer);
      job.timer = null;
    }

    removeQueuedJob(job);

    if (job.worker) {
      try {
        job.worker.terminate();
      } catch (error) {
        /* ignore */
      }

      job.worker = null;
    }

    if (job.workerUrl) {
      try {
        URL.revokeObjectURL(job.workerUrl);
      } catch (error) {
        /* ignore */
      }

      job.workerUrl = null;
    }

    jobs.delete(job.requestId);

    if (activeJob === job) {
      activeJob = null;
    }

    // 释放当前任务后启动下一个压缩任务。
    setTimeout(pumpQueue, 0);
  }


  function finishJob(job, type, extra, transfer) {
    if (!job || job.closed) return;

    try {
      postToPage(
        type,
        job.requestId,
        extra,
        transfer
      );

    } catch (error) {
      if (type !== 'error' && type !== 'unavailable') {
        try {
          postToPage('error', job.requestId, {
            message:
              '无法向主脚本返回压缩结果：' +
              (error.message || String(error))
          });
        } catch (ignored) {
          /* ignore */
        }
      }
    }

    cleanupJob(job);
  }


  /* =========================================================
   * 创建并初始化 Worker
   * ========================================================= */

  function startJob(job) {
    activeJob = job;
    job.phase = 'loading';

    try {
      const blob = new Blob(
        [createWorkerSource()],
        { type: 'text/javascript' }
      );

      job.workerUrl = URL.createObjectURL(blob);
      job.worker = new Worker(job.workerUrl);

    } catch (error) {
      finishJob(job, 'unavailable', {
        message:
          '无法创建 7z Worker：' +
          (error.message || String(error))
      });

      return;
    }


    // 初始化超时。
    job.timer = setTimeout(() => {
      if (job.phase === 'loading') {
        finishJob(job, 'unavailable', {
          message: '7z 引擎初始化超时'
        });

      } else if (job.phase === 'compressing') {
        finishJob(job, 'error', {
          message: '7z 压缩超时'
        });
      }
    }, INIT_TIMEOUT);


    /* =====================================================
     * Worker 消息接收
     * ===================================================== */

    job.worker.onmessage = (event) => {
      if (job.closed) return;

      const message = event.data || {};

      if (message.type === 'ready') {
        if (job.timer) {
          clearTimeout(job.timer);
        }

        job.timer = null;
        job.phase = 'ready';

        postToPage('ready', job.requestId);
        return;
      }


      if (message.type === 'init-error') {
        finishJob(job, 'unavailable', {
          message: message.message || '7z 引擎初始化失败'
        });

        return;
      }


      if (message.type === 'progress') {
        postToPage('progress', job.requestId, {
          percent: Number(message.percent) || 0,
          stage: message.stage || '正在执行 7z 固实压缩'
        });

        return;
      }


      if (message.type === 'result') {
        if (
          !(message.buffer instanceof ArrayBuffer) ||
          message.buffer.byteLength < 32
        ) {
          finishJob(job, 'error', {
            message: 'Worker 返回了无效的 7z 数据'
          });

          return;
        }

        finishJob(
          job,
          'result',
          { buffer: message.buffer },
          [message.buffer]
        );

        return;
      }


      if (message.type === 'error') {
        finishJob(job, 'error', {
          message: message.message || '7z 压缩失败'
        });
      }
    };


    job.worker.onerror = (event) => {
      const type = job.phase === 'loading'
        ? 'unavailable'
        : 'error';

      finishJob(job, type, {
        message: event.message || '7z Worker 运行失败'
      });
    };


    job.worker.onmessageerror = () => {
      const type = job.phase === 'loading'
        ? 'unavailable'
        : 'error';

      finishJob(job, type, {
        message: '7z Worker 消息解码失败'
      });
    };


    try {
      job.worker.postMessage({ type: 'init' });

    } catch (error) {
      finishJob(job, 'unavailable', {
        message:
          '无法启动 7z Worker：' +
          (error.message || String(error))
      });
    }
  }


  /* =========================================================
   * 全局串行队列
   * ========================================================= */

  function pumpQueue() {
    if (activeJob) return;

    while (queue.length) {
      const job = queue.shift();

      if (
        !job ||
        job.closed ||
        !jobs.has(job.requestId)
      ) {
        continue;
      }

      startJob(job);
      return;
    }
  }


  /* =========================================================
   * 处理主脚本的扩展检测请求
   * ========================================================= */

  function handleProbe(message) {
    const requestId = message.requestId;
    const existing = jobs.get(requestId);

    // 避免同一请求重复创建任务。
    if (existing) {
      if (existing.phase === 'ready') {
        postToPage('ready', requestId);

      } else {
        postToPage('loading', requestId, {
          stage: existing.phase === 'queued'
            ? '等待 7z 压缩队列'
            : '正在初始化 7z 引擎'
        });
      }

      return;
    }

    const job = {
      requestId,
      phase: 'queued',
      worker: null,
      workerUrl: null,
      timer: null,
      closed: false,
    };

    jobs.set(requestId, job);
    queue.push(job);

    postToPage('loading', requestId, {
      stage: activeJob
        ? '等待 7z 压缩队列'
        : '正在初始化 7z 引擎'
    });

    pumpQueue();
  }


  /* =========================================================
   * 接收主脚本传来的图片
   * ========================================================= */

  function handleCompress(message) {
    const job = jobs.get(message.requestId);

    if (!job || job.closed) return;

    if (
      job !== activeJob ||
      job.phase !== 'ready' ||
      !job.worker
    ) {
      finishJob(job, 'error', {
        message: '7z 压缩任务状态异常，请重试'
      });

      return;
    }

    const files = Array.isArray(message.files)
      ? message.files
      : [];

    if (!files.length) {
      finishJob(job, 'error', {
        message: '主脚本没有提供待压缩文件'
      });

      return;
    }

    const transfer = [];

    for (const file of files) {
      if (!file || !isSafeFileName(file.name)) {
        finishJob(job, 'error', {
          message: '收到不符合安全规则的文件名'
        });

        return;
      }

      if (!(file.data instanceof ArrayBuffer)) {
        finishJob(job, 'error', {
          message: '收到无效的图片二进制数据：' + file.name
        });

        return;
      }

      transfer.push(file.data);
    }

    job.phase = 'compressing';

    job.timer = setTimeout(() => {
      finishJob(job, 'error', {
        message: '7z 压缩超过 30 分钟，已终止 Worker'
      });
    }, COMPRESS_TIMEOUT);


    try {
      // 将 ArrayBuffer 所有权转移给 Worker。
      job.worker.postMessage(
        { type: 'compress', files },
        transfer
      );

    } catch (error) {
      finishJob(job, 'error', {
        message:
          '无法向 Worker 传递图片数据：' +
          (error.message || String(error))
      });
    }
  }


  /* =========================================================
   * 取消请求
   * ========================================================= */

  function handleCancel(message) {
    const job = jobs.get(message.requestId);

    if (!job) return;

    // 排队中的任务直接移除；
    // 运行中的任务会终止对应 Worker。
    cleanupJob(job);
  }


  /* =========================================================
   * 主脚本通信入口
   * ========================================================= */

  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin) return;

    const message = event.data;

    if (
      !message ||
      message.channel !== CHANNEL ||
      message.sender !== 'main' ||
      typeof message.requestId !== 'string'
    ) {
      return;
    }

    if (message.type === 'probe') {
      handleProbe(message);

    } else if (message.type === 'compress') {
      handleCompress(message);

    } else if (message.type === 'cancel') {
      handleCancel(message);
    }
  });


  console.info('[AdvancedPixiv 7z] 扩展已就绪');

})();
