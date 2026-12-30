# 第三方组件与许可声明

本项目以 MIT License 发布（Copyright 2026 Xiaoxie）。以下第三方组件随前端静态页面一并分发或随源码提供，其版权归各自作者所有，许可条件如下。

## Alpine.js 3.17.4

- 位置：`dist/vendor/alpine.min.js`
- 用途：前端轻量级响应式交互。
- 许可：MIT License。
- 上游项目：https://github.com/alpinejs/alpine
- 原文件首行许可头保留：`/*! Alpine.js 3.17.4 | MIT License | https://github.com/alpinejs/alpine */`
- 版权归 Caleb Porzio 及 Alpine.js 贡献者所有；未在本地捆绑文件中找到单独版权行，此处依上游项目信息列示。

## @vue/shared 3.5.41 与 @vue/reactivity 3.5.41

- 位置：随 `dist/vendor/alpine.min.js` 一同捆绑，并非单独安装的依赖。
- 原捆绑文件尾部保留了以下声明：

```text
@vue/shared/dist/shared.esm-bundler.js:
  (**
  * @vue/shared v3.5.41
  * (c) 2018-present Yuxi (Evan) You and Vue contributors
  * @license MIT
  **)

@vue/reactivity/dist/reactivity.esm-bundler.js:
  (**
  * @vue/reactivity v3.5.41
  * (c) 2018-present Yuxi (Evan) You and Vue contributors
  * @license MIT
  **)
```

## MIT License 完整文本

The following license text applies to the third-party components listed above, with the respective copyright holders identified in each section:

```text
MIT License

Copyright (c) Alpine.js: Caleb Porzio and contributors
Copyright (c) Vue: 2018-present Yuxi (Evan) You and Vue contributors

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

本仓库不包含其他第三方 npm 运行时依赖，也未采用 GPL、AGPL 或带非商业限制的第三方代码。
