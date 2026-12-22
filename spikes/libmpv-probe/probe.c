// libmpv 首帧探针（方案 A）：dlopen 小丑鱼 app 打包的 libmpv.2.dylib，
// loadfile 一条 HLS m3u8，量 time-pos 首次出现（首帧）与 END_FILE。
// 编译：clang -O1 -o /tmp/libmpv-probe/MacOS/probe probe.c -I<mpv include> -ldl
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include <dlfcn.h>
#include <mpv/client.h>

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}

static typeof(&mpv_create)              p_mpv_create;
static typeof(&mpv_set_option_string)   p_mpv_set_option_string;
static typeof(&mpv_initialize)          p_mpv_initialize;
static typeof(&mpv_command)             p_mpv_command;
static typeof(&mpv_wait_event)          p_mpv_wait_event;
static typeof(&mpv_error_string)        p_mpv_error_string;
static typeof(&mpv_terminate_destroy)   p_mpv_terminate_destroy;
static typeof(&mpv_observe_property)    p_mpv_observe_property;
static typeof(&mpv_get_property_string) p_mpv_get_property_string;
static typeof(&mpv_free)                p_mpv_free;
static typeof(&mpv_request_log_messages) p_mpv_request_log_messages;
static typeof(&mpv_client_api_version)  p_mpv_client_api_version;

#define LOAD(name) do { \
    *(void **)(&p_##name) = dlsym(h, #name); \
    if (!p_##name) { fprintf(stderr, "dlsym %s failed: %s\n", #name, dlerror()); return 2; } \
} while (0)

int main(int argc, char **argv) {
    const char *url  = (argc > 1) ? argv[1] : getenv("PROBE_URL");
    const char *mode = (argc > 2) ? argv[2] : "null";   // null | image
    const char *lib  = (argc > 3) ? argv[3] : "/tmp/libmpv-probe/Frameworks/libmpv.2.dylib";
    if (!url) { fprintf(stderr, "usage: probe <url> [null|image] [libmpv.path]\n"); return 1; }

    void *h = dlopen(lib, RTLD_NOW | RTLD_GLOBAL);
    if (!h) { fprintf(stderr, "dlopen FAILED: %s\n", dlerror()); return 2; }
    printf("DLOPEN_OK %s\n", lib);

    LOAD(mpv_create);
    LOAD(mpv_set_option_string);
    LOAD(mpv_initialize);
    LOAD(mpv_command);
    LOAD(mpv_wait_event);
    LOAD(mpv_error_string);
    LOAD(mpv_terminate_destroy);
    LOAD(mpv_observe_property);
    LOAD(mpv_get_property_string);
    LOAD(mpv_free);
    LOAD(mpv_request_log_messages);
    LOAD(mpv_client_api_version);

    unsigned long v = p_mpv_client_api_version();
    printf("CLIENT_API %lu.%lu\n", v >> 16, v & 0xFFFF);

    mpv_handle *ctx = p_mpv_create();
    if (!ctx) { fprintf(stderr, "mpv_create returned NULL\n"); return 3; }

    p_mpv_set_option_string(ctx, "terminal", "no");
    p_mpv_set_option_string(ctx, "ao", "null");
    p_mpv_set_option_string(ctx, "msg-level", "all=info");
    p_mpv_set_option_string(ctx, "frames", getenv("PROBE_FRAMES") ? getenv("PROBE_FRAMES") : "1");   /* 默认解 1 帧即 EOF */
    if (strcmp(mode, "image") == 0) {
        p_mpv_set_option_string(ctx, "vo", "image");
        p_mpv_set_option_string(ctx, "vo-image-format", "png");
        p_mpv_set_option_string(ctx, "o", "/tmp/libmpv-probe/frames/f_%03d.png");
        p_mpv_set_option_string(ctx, "vo-image-outdir", "/tmp/libmpv-probe/frames");
    } else {
        p_mpv_set_option_string(ctx, "vo", "null");
        p_mpv_set_option_string(ctx, "hwdec", "no");
    }

    p_mpv_request_log_messages(ctx, "info");
    int r = p_mpv_initialize(ctx);
    if (r < 0) { fprintf(stderr, "initialize FAILED: %s\n", p_mpv_error_string(r)); return 4; }
    printf("INIT_OK\n");

    p_mpv_observe_property(ctx, 1, "time-pos", MPV_FORMAT_DOUBLE);
    p_mpv_observe_property(ctx, 2, "vo-configured", MPV_FORMAT_FLAG);
    p_mpv_observe_property(ctx, 3, "width", MPV_FORMAT_INT64);
    p_mpv_observe_property(ctx, 4, "height", MPV_FORMAT_INT64);

    double t0 = now_ms();
    const char *cmd[] = {"loadfile", url, NULL};
    r = p_mpv_command(ctx, cmd);
    if (r < 0) { fprintf(stderr, "loadfile FAILED: %s\n", p_mpv_error_string(r)); return 5; }
    printf("LOADFILE_SENT\n");

    double t_first = -1, t_loaded = -1, t_end = -1;
    int gwidth = 0, gheight = 0, vo_conf = 0;

    for (;;) {
        mpv_event *ev = p_mpv_wait_event(ctx, 0.2);
        double t = now_ms() - t0;
        if (ev && ev->event_id != MPV_EVENT_NONE) {
            switch (ev->event_id) {
            case MPV_EVENT_LOG_MESSAGE: {
                mpv_event_log_message *m = ev->data;
                if (m->level && (m->level[0] == 'e' || m->level[0] == 'w' || m->level[0] == 'f'))
                    printf("[%6.0fms] LOG %s/%s: %s", t, m->prefix, m->level, m->text);
                break;
            }
            case MPV_EVENT_PROPERTY_CHANGE: {
                mpv_event_property *p = ev->data;
                if (p->format == MPV_FORMAT_NONE || !p->data) break;
                if (strcmp(p->name, "time-pos") == 0 && p->format == MPV_FORMAT_DOUBLE) {
                    if (t_first < 0) {
                        t_first = t;
                        printf("[%6.0fms] FIRST_TIME_POS time-pos=%.3f\n", t, *(double *)p->data);
                    }
                } else if (strcmp(p->name, "width") == 0 && p->format == MPV_FORMAT_INT64) {
                    gwidth = (int)*(int64_t *)p->data;
                    printf("[%6.0fms] WIDTH %d\n", t, gwidth);
                } else if (strcmp(p->name, "height") == 0 && p->format == MPV_FORMAT_INT64) {
                    gheight = (int)*(int64_t *)p->data;
                    printf("[%6.0fms] HEIGHT %d\n", t, gheight);
                } else if (strcmp(p->name, "vo-configured") == 0 && p->format == MPV_FORMAT_FLAG) {
                    vo_conf = *(int *)p->data;
                    printf("[%6.0fms] VO_CONFIGURED %d\n", t, vo_conf);
                }
                break;
            }
            case MPV_EVENT_FILE_LOADED:
                t_loaded = t;
                printf("[%6.0fms] FILE_LOADED\n", t);
                break;
            case MPV_EVENT_END_FILE: {
                mpv_event_end_file *ef = ev->data;
                t_end = t;
                printf("[%6.0fms] END_FILE reason=%d error=%d (%s)\n",
                       t, (int)ef->reason, ef->error,
                       ef->error ? p_mpv_error_string(ef->error) : "ok");
                goto done;
            }
            default:
                break;
            }
        }
        if (t > 20000) { printf("TIMEOUT after %.0fms\n", t); break; }
    }

done:
    if (gwidth == 0 || gheight == 0) {
        char *s = p_mpv_get_property_string(ctx, "width");
        if (s) { gwidth = atoi(s); p_mpv_free(s); }
        s = p_mpv_get_property_string(ctx, "height");
        if (s) { gheight = atoi(s); p_mpv_free(s); }
    }
    printf("RESULT loaded_ms=%.0f first_pos_ms=%.0f end_ms=%.0f w=%d h=%d vo_configured=%d\n",
           t_loaded, t_first, t_end, gwidth, gheight, vo_conf);

    p_mpv_terminate_destroy(ctx);
    dlclose(h);
    return 0;
}
