# 第三方声明 / Third-party notices

蓝兔自身的代码以 MIT 许可证发布，见 [LICENSE](LICENSE)。本文件列出随蓝兔一起分发的第三方代码和文件。
由 `npm run notices` 生成，依赖变化后重新运行；请不要手工修改。

## 运行时依赖

`package.json` 的直接依赖。间接依赖的许可证全文在各自包目录里（`node_modules/<包名>/LICENSE`），随依赖一起分发。

| 包 | 版本 | 许可证 | 来源 |
|---|---|---|---|
| `@aws-sdk/client-s3` | 3.1200.0 | Apache-2.0 | <https://github.com/aws/aws-sdk-js-v3> |
| `@aws-sdk/s3-request-presigner` | 3.1200.0 | Apache-2.0 | <https://github.com/aws/aws-sdk-js-v3> |
| `@fastify/cookie` | 11.1.6 | MIT | <https://github.com/fastify/fastify-cookie> |
| `@fastify/cors` | 11.4.3 | MIT | <https://github.com/fastify/fastify-cors> |
| `ag-psd` | 34.4.5 | MIT | <https://github.com/Agamnentzar/ag-psd> |
| `better-sqlite3` | 13.2.0 | MIT | <https://github.com/WiseLibs/better-sqlite3> |
| `fastify` | 5.12.10 | MIT | <https://github.com/fastify/fastify> |
| `kysely` | 0.29.10 | MIT | <https://github.com/kysely-org/kysely> |
| `openfig-core` | 0.4.1 | MIT | <https://github.com/OpenFig-org/openfig-core> |
| `pg` | 8.23.1 | MIT | <https://github.com/brianc/node-postgres> |
| `redis` | 5.12.5 | MIT | <https://github.com/redis/node-redis> |
| `sharp` | 0.35.6 | Apache-2.0 | <https://github.com/lovell/sharp> |

## 依赖自带的本地库

- `sharp`（Apache-2.0）在运行时加载预编译的 **libvips** 和它依赖的库；它们在各平台的 `@img/sharp-libvips-*` 包里（当前 1.3.5），随 `sharp` 按平台安装，Docker 镜像里也是这样。这些包以 **LGPL-3.0-or-later** 声明：libvips、glib、librsvg、libheif、pango 等按 LGPLv3 使用，其余是 MIT、BSD 一类，逐个库的许可见包内的 `README.md`。蓝兔只通过 `sharp` 的 JavaScript 接口使用它们，不修改，也不把它们编进自己的代码：它们是随 npm 包原样分发的动态库，可以换成自己编译的版本（安装 `sharp` 时设 `SHARP_FORCE_GLOBAL_LIBVIPS=1`，用系统里 `pkg-config` 找得到的 libvips）。libvips 的源码见 <https://github.com/libvips/libvips>，预编译包的构建脚本和各依赖库的版本见 <https://github.com/lovell/sharp-libvips>。
- `better-sqlite3`（MIT）编进了 **SQLite** 的合并源码（当前 3.54.1）。SQLite 的作者放弃了对源码的版权，见源码开头的说明和 <https://www.sqlite.org/copyright.html>。

## 打进浏览器脚本的库

下面的库由 esbuild 打包进 `dist/vendor/` 的脚本。打包后的文件不带各库的许可证文件，所以许可证全文收录在这里。

### ag-psd 34.4.5（MIT），<https://github.com/Agamnentzar/ag-psd>

```
The MIT License (MIT)

Copyright (c) 2016 Agamnentzar

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.



Any image or brush files included in this repository are not covered by this
license and belong to their copyright holders.

CMYK to RGB conversion coefficients in src/psdReader.ts are taken from pdf.js
(https://github.com/mozilla/pdf.js), Copyright 2012 Mozilla Foundation,
licensed under the Apache License, Version 2.0
(http://www.apache.org/licenses/LICENSE-2.0).
```

### base64-js 1.5.1（MIT），<https://github.com/beatgammit/base64-js>

```
The MIT License (MIT)

Copyright (c) 2014 Jameson Little

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### fflate 0.8.3（MIT），<https://github.com/101arrowz/fflate>

```
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### fzstd 0.1.1（MIT），<https://github.com/101arrowz/fzstd>

```
MIT License

Copyright (c) 2020 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### kiwi-schema 0.5.0（MIT），<https://github.com/evanw/kiwi>

```
kiwi-schema 0.5.0 (https://github.com/evanw/kiwi) is published under the MIT
licence, but the npm package carries no licence file. The notice below is the
LICENSE.md of that repository.

Copyright (c) 2016-2023 Evan Wallace

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### openfig-core 0.4.1（MIT），<https://github.com/OpenFig-org/openfig-core>

```
openfig-core 0.4.1 (https://github.com/OpenFig-org/openfig-core) declares the
MIT licence in its package.json and its README. Neither the npm package nor the
repository carries a licence file or a copyright line, so there is no copyright
notice to reproduce here; the licence text follows.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### pako 2.1.0（(MIT AND Zlib)），<https://github.com/nodeca/pako>

```
(The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## 随仓库分发的第三方文件

- `test/real/package/`：`@sketch-hq/sketch-reference-files` 2.3.0，MIT，<https://github.com/sketch-hq/sketch-reference-files>。Sketch 各版本、各功能的参考文件，只用于测试；许可证全文在同目录的 `LICENSE.md`，请保留。

## Docker 镜像

`server/Dockerfile` 在 `node:22-slim` 之上安装 Debian 的 `gosu`；`WITH_CHROMIUM=1` 时再安装 `chromium` 和 `fonts-wqy-microhei`。它们各自的许可见镜像内 `/usr/share/doc/<包名>/copyright`。
