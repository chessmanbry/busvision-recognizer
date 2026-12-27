#include <jni.h>
#include <android/asset_manager_jni.h>
#include <net.h>
#include <algorithm>
#include <vector>
#include <memory>

// One Java worker owns this network, including destruction. No frame queue.
#define JNI_METHOD(name) Java_com_chessman_busvision2_busvisionnative_YoloEngine_##name
extern "C" JNIEXPORT jlong JNICALL JNI_METHOD(open)(JNIEnv* env, jclass, jobject assets) {
    auto manager = AAssetManager_fromJava(env, assets);
    if (!manager) return 0;
    auto net = std::make_unique<ncnn::Net>();
    net->opt.num_threads = 2;
    net->opt.openmp_blocktime = 0;
    net->opt.use_fp16_storage = true;
    net->opt.use_fp16_packed = true;
    net->opt.use_fp16_arithmetic = true;
    if (net->load_param(manager,"yolox/s.param") || net->load_model(manager,"yolox/s.bin")) return 0;
    return reinterpret_cast<jlong>(net.release());
}

extern "C" JNIEXPORT void JNICALL JNI_METHOD(close)(JNIEnv*, jclass, jlong handle) {
    delete reinterpret_cast<ncnn::Net*>(handle);
}

extern "C" JNIEXPORT jfloatArray JNICALL JNI_METHOD(run)(JNIEnv* env, jclass, jlong handle, jobject image) {
    auto net = reinterpret_cast<ncnn::Net*>(handle);
    auto pixels = ncnn::Mat::from_android_bitmap(env, image, ncnn::Mat::PIXEL_BGR);
    if (!net || pixels.empty() || pixels.w != 320 || pixels.h != 320) return nullptr;
    auto extractor = net->create_extractor();
    ncnn::Mat output;
    if (extractor.input("in0",pixels) || extractor.extract("out0",output) ||
        output.w != 85 || output.h != 2100 || output.c != 1 || output.elemsize != 4) return nullptr;
    std::vector<float> rows;
    for (int i=0; i<output.h; ++i) {
        const float* row = output.row(i);
        float score = row[4]*row[10];
        if (score >= 0.55f && *std::max_element(row+5,row+85) == row[10])
            rows.insert(rows.end(),{float(i),row[0],row[1],row[2],row[3],score});
    }
    auto result = env->NewFloatArray(rows.size());
    if (result && !rows.empty()) env->SetFloatArrayRegion(result,0,rows.size(),rows.data());
    return result;
}
