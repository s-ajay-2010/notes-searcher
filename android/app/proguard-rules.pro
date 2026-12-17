# kotlinx.serialization and OkHttp ship their own R8 rules; keep our serializable models' names readable in crashes.
-keepattributes *Annotation*, InnerClasses
-keep,includedescriptorclasses class app.notessearcher.data.**$$serializer { *; }
-keepclassmembers class app.notessearcher.data.** { *** Companion; }
