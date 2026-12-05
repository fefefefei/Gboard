// 系统自带的 sleep 是平台二进制，复制到别处运行会被内核终止，所以测试自己编译这个假进程
// 收到 SIGTERM 后正常退出，被终止时不会在测试输出里留下作业通知
#include <signal.h>
#include <unistd.h>

static volatile sig_atomic_t stopped = 0;

static void stop(int signo) { stopped = 1; }

int main(void) {
    signal(SIGTERM, stop);
    while (!stopped) sleep(1);
    return 0;
}
